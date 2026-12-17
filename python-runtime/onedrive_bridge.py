#!/usr/bin/env python3
"""JSON-in/JSON-out bridge for the host-managed Microsoft OneDrive connector.

The Electron main process owns the encrypted MSAL cache. This process receives
an in-memory cache snapshot on stdin and returns the updated snapshot on stdout.
No token is written to disk and no credential is sent to the renderer or Agent.
"""
from __future__ import annotations

import asyncio
import base64
import json
import re
import sys
from typing import Any

import msal
from azure.core.credentials import AccessToken
from azure.core.credentials_async import AsyncTokenCredential
from msgraph import GraphServiceClient
from msgraph.generated.models.drive_item import DriveItem
from msgraph.generated.models.file import File


GRAPH_SCOPES = {
    "read-only": ["Files.Read"],
    "full": ["Files.ReadWrite"],
}
MAX_FILE_BYTES = 256 * 1024
MAX_SEARCH_RESULTS = 100
MAX_SEARCH_FOLDERS = 500
MAX_SEARCH_DEPTH = 6


class ConnectorError(Exception):
    pass


class MsalTokenCredential(AsyncTokenCredential):
    """Async Azure credential adapter backed by MSAL's serializable cache."""

    def __init__(self, application: msal.PublicClientApplication, account: dict[str, Any],
                 scopes: list[str]) -> None:
        self.application = application
        self.account = account
        self.scopes = scopes

    def _acquire_token(self, requested: list[str]) -> AccessToken:
        result = self.application.acquire_token_silent(requested, account=self.account)
        if not result or "access_token" not in result:
            raise ConnectorError(
                "Microsoft 登录已过期，或当前授权范围不足。请在 OneDrive 设置中重新连接并授权。"
            )
        return AccessToken(result["access_token"], int(result["expires_on"]))

    async def get_token(self, *scopes: str, **kwargs: Any) -> AccessToken:
        requested = list(scopes) or self.scopes
        return await asyncio.to_thread(self._acquire_token, requested)

    async def close(self) -> None:
        return None


def _application(payload: dict[str, Any], scopes: list[str]) -> tuple[msal.PublicClientApplication, msal.SerializableTokenCache, dict[str, Any]]:
    client_id = str(payload.get("clientId") or "").strip()
    if not client_id or len(client_id) > 200:
        raise ConnectorError("请先在 OneDrive 设置中填写 Microsoft Entra 应用的 Client ID。")
    cache = msal.SerializableTokenCache()
    cache_snapshot = payload.get("tokenCache")
    if isinstance(cache_snapshot, str) and cache_snapshot:
        cache.deserialize(cache_snapshot)
    authority = str(payload.get("authority") or "https://login.microsoftonline.com/organizations")
    if not authority.startswith("https://login.microsoftonline.com/"):
        raise ConnectorError("只允许使用 Microsoft Entra 公有云登录端点。")
    application = msal.PublicClientApplication(
        client_id=client_id,
        authority=authority,
        token_cache=cache,
    )
    accounts = application.get_accounts()
    preferred = str(payload.get("account") or "")
    account = next((item for item in accounts if item.get("username") == preferred), None)
    if account is None and accounts:
        account = accounts[0]
    if account is None and payload.get("action") != "connect":
        raise ConnectorError("OneDrive 尚未登录，请先连接 Microsoft 365 账号。")
    return application, cache, account or {}


def _client(application: msal.PublicClientApplication, account: dict[str, Any],
            scopes: list[str]) -> GraphServiceClient:
    credential = MsalTokenCredential(application, account, scopes)
    return GraphServiceClient(credentials=credential, scopes=scopes)


async def _drive_id(client: GraphServiceClient) -> str:
    drive = await client.me.drive.get()
    if not drive or not drive.id:
        raise ConnectorError("当前 Microsoft 365 账号没有可访问的 OneDrive 云盘。")
    return str(drive.id)


def _safe_parts(value: str, allow_empty: bool = False) -> list[str]:
    raw = str(value or "").replace("\\", "/")
    if not raw and allow_empty:
        return []
    if raw.startswith("/") or raw.endswith("/") or "\x00" in raw:
        raise ConnectorError("路径必须是相对于所选 OneDrive Workspace 的相对路径。")
    parts = raw.split("/")
    if any(part in ("", ".", "..") or len(part) > 255 for part in parts):
        raise ConnectorError("路径包含空目录、当前目录或上级目录引用。")
    if any(":" in part for part in parts):
        raise ConnectorError("路径不能包含冒号或 OneDrive 特殊路径语法。")
    return parts


async def _root_folder(client: GraphServiceClient, drive_id: str) -> tuple[Any, str]:
    item = await client.drives.by_drive_id(drive_id).root.get()
    if item is None or not item.id:
        raise ConnectorError("当前 OneDrive 根目录无法访问。")
    return item, str(item.id)


async def _children(client: GraphServiceClient, drive_id: str, folder_id: str) -> list[Any]:
    builder = client.drives.by_drive_id(drive_id).items.by_drive_item_id(folder_id).children
    response = await builder.get()
    result: list[Any] = []
    while response:
        result.extend(response.value or [])
        next_link = response.odata_next_link
        if not next_link:
            break
        response = await builder.with_url(next_link).get()
    return result


async def _resolve_folder(client: GraphServiceClient, drive_id: str, root_id: str,
                          relative_path: str) -> tuple[Any, str]:
    parts = _safe_parts(relative_path, allow_empty=True)
    if root_id == "root":
        item, current_id = await _root_folder(client, drive_id)
    else:
        item = await client.drives.by_drive_id(drive_id).items.by_drive_item_id(root_id).get()
        if item is None or not item.id:
            raise ConnectorError("OneDrive Workspace 根目录不存在或当前账号无权访问。")
        current_id = str(item.id)
    for part in parts:
        match = next((entry for entry in await _children(client, drive_id, current_id)
                      if entry.name == part and entry.folder is not None), None)
        if match is None or not match.id:
            raise ConnectorError("找不到目录，或该路径不属于当前 OneDrive Workspace：" + relative_path)
        item = match
        current_id = str(match.id)
    return item, current_id


async def _resolve_file(client: GraphServiceClient, drive_id: str, root_id: str,
                        relative_path: str) -> tuple[Any, str]:
    parts = _safe_parts(relative_path)
    parent_path = "/".join(parts[:-1])
    parent, parent_id = await _resolve_folder(client, drive_id, root_id, parent_path)
    target = next((entry for entry in await _children(client, drive_id, parent_id)
                   if entry.name == parts[-1]), None)
    if target is None or not target.id or target.folder is not None:
        raise ConnectorError("找不到文件，或目标不是文件：" + relative_path)
    return target, parent_id


def _entry(item: Any, relative_path: str) -> dict[str, Any]:
    return {
        "id": str(item.id or ""),
        "name": str(item.name or ""),
        "path": relative_path,
        "isFolder": item.folder is not None,
        "size": int(item.size) if item.size is not None else None,
        "modifiedAt": item.last_modified_date_time.isoformat() if item.last_modified_date_time else None,
        "webUrl": str(item.web_url) if item.web_url else None,
    }


async def _list(client: GraphServiceClient, drive_id: str, root_id: str,
                relative_path: str) -> dict[str, Any]:
    folder, folder_id = await _resolve_folder(client, drive_id, root_id, relative_path)
    rows = []
    prefix = relative_path.strip("/")
    for item in await _children(client, drive_id, folder_id):
        child_path = (prefix + "/" if prefix else "") + str(item.name or "")
        rows.append(_entry(item, child_path))
    rows.sort(key=lambda row: (not row["isFolder"], row["name"].casefold()))
    return {
        "currentFolderId": folder_id,
        "currentFolderName": str(folder.name or "OneDrive"),
        "currentPath": prefix,
        "entries": rows,
    }


async def _search(client: GraphServiceClient, drive_id: str, root_id: str,
                  query: str) -> list[dict[str, Any]]:
    needle = query.strip().casefold()
    if len(needle) < 2:
        raise ConnectorError("搜索关键词至少需要两个字符。")
    results: list[dict[str, Any]] = []
    if root_id == "root":
        _, root_id = await _root_folder(client, drive_id)
    pending: list[tuple[str, str, int]] = [(root_id, "", 0)]
    visited: set[str] = set()
    while pending and len(visited) < MAX_SEARCH_FOLDERS and len(results) < MAX_SEARCH_RESULTS:
        folder_id, prefix, depth = pending.pop()
        if folder_id in visited:
            continue
        visited.add(folder_id)
        for item in await _children(client, drive_id, folder_id):
            name = str(item.name or "")
            item_path = (prefix + "/" if prefix else "") + name
            if needle in name.casefold():
                results.append(_entry(item, item_path))
                if len(results) >= MAX_SEARCH_RESULTS:
                    break
            if item.folder is not None and item.id and depth < MAX_SEARCH_DEPTH:
                pending.append((str(item.id), item_path, depth + 1))
    return results


async def _run_graph(payload: dict[str, Any], application: msal.PublicClientApplication,
                     account: dict[str, Any], scopes: list[str]) -> dict[str, Any]:
    client = _client(application, account, scopes)
    drive_id = await _drive_id(client)
    root_id = str(payload.get("rootFolderId") or "root")
    action = payload.get("action")

    if action == "list":
        return {"listing": await _list(client, drive_id, root_id, str(payload.get("path") or ""))}

    if action == "search":
        query = str(payload.get("query") or "")
        return {"results": await _search(client, drive_id, root_id, query)}

    if action == "read":
        relative_path = str(payload.get("path") or "")
        item, _ = await _resolve_file(client, drive_id, root_id, relative_path)
        content = await client.drives.by_drive_id(drive_id).items.by_drive_item_id(item.id).content.get()
        if content is None:
            content = b""
        if len(content) > MAX_FILE_BYTES:
            raise ConnectorError("文件超过 256 KB，当前 OneDrive 文本工具不读取该文件。")
        try:
            content.decode("utf-8", errors="strict")
        except UnicodeDecodeError as error:
            raise ConnectorError("当前工具只读取 UTF-8 文本文件；二进制文件不能作为文本读取。") from error
        return {"contentBase64": base64.b64encode(content).decode("ascii"), "size": len(content)}

    if action == "write":
        relative_path = str(payload.get("path") or "")
        parts = _safe_parts(relative_path)
        raw_content = payload.get("contentBase64")
        if not isinstance(raw_content, str):
            raise ConnectorError("缺少文件内容。")
        content = base64.b64decode(raw_content, validate=True)
        if len(content) > MAX_FILE_BYTES:
            raise ConnectorError("文件内容超过 256 KB。")
        parent_path = "/".join(parts[:-1])
        _, parent_id = await _resolve_folder(client, drive_id, root_id, parent_path)
        children = await _children(client, drive_id, parent_id)
        existing = next((entry for entry in children if entry.name == parts[-1]), None)
        if existing is not None and existing.folder is not None:
            raise ConnectorError("目标路径是目录，不能作为文件覆盖。")
        if existing is not None and existing.id:
            item_id = str(existing.id)
        else:
            created = DriveItem(name=parts[-1], file=File())
            created_item = await client.drives.by_drive_id(drive_id).items.by_drive_item_id(parent_id).children.post(created)
            if not created_item or not created_item.id:
                raise ConnectorError("OneDrive 未返回新文件 ID。")
            item_id = str(created_item.id)
        saved = await client.drives.by_drive_id(drive_id).items.by_drive_item_id(item_id).content.put(content)
        return {"saved": True, "id": item_id, "name": parts[-1],
                "size": int(saved.size) if saved and saved.size is not None else len(content)}

    if action == "set-root":
        folder_id = str(payload.get("folderId") or "")
        folder = (
            (await _root_folder(client, drive_id))[0]
            if folder_id == "root"
            else await client.drives.by_drive_id(drive_id).items.by_drive_item_id(folder_id).get()
        )
        if not folder or folder.folder is None:
            raise ConnectorError("Workspace 根目录必须是当前 OneDrive 中可访问的文件夹。")
        return {"rootFolderId": str(folder.id), "rootFolderName": str(folder.name or "OneDrive")}

    raise ConnectorError("Unsupported OneDrive operation.")


def main() -> None:
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        if not isinstance(payload, dict):
            raise ConnectorError("Invalid request.")
        mode = str(payload.get("accessMode") or "read-only")
        if mode not in GRAPH_SCOPES:
            raise ConnectorError("Invalid OneDrive access mode.")
        scopes = GRAPH_SCOPES[mode]
        application, cache, account = _application(payload, scopes)
        action = payload.get("action")
        if action == "connect":
            result = application.acquire_token_interactive(
                scopes=scopes,
                prompt="select_account",
                timeout=300,
                port=0,
            )
            if not result or "access_token" not in result:
                detail = str((result or {}).get("error_description") or (result or {}).get("error") or "Microsoft sign-in did not complete.")
                raise ConnectorError(detail[:1000])
            accounts = application.get_accounts()
            claims = result.get("id_token_claims") or {}
            username = str(claims.get("preferred_username") or claims.get("upn") or "")
            if not username and accounts:
                username = str(accounts[0].get("username") or "")
            response = {
                "connected": True,
                "account": username,
                "displayName": username,
            }
        else:
            if not account:
                raise ConnectorError("OneDrive 尚未登录，请先连接 Microsoft 365 账号。")
            response = asyncio.run(_run_graph(payload, application, account, scopes))
        response["tokenCache"] = cache.serialize()
        print(json.dumps({"ok": True, "result": response}, ensure_ascii=False))
    except Exception as error:  # Return a single structured error; never emit tokens.
        print(json.dumps({"ok": False, "error": str(error)[:2000]}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
