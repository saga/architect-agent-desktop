import { safeStorage } from "electron";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  OneDriveAccessMode,
  OneDriveFolderListing,
  OneDriveStatus,
} from "../shared/types";
import { PythonRuntime } from "./python-runtime";

type BridgeResult<T extends Record<string, unknown>> = T & { tokenCache: string };

interface StoredOneDriveState {
  version: 1;
  clientId: string;
  authority: string;
  accessMode: OneDriveAccessMode;
  account: string | null;
  encryptedTokenCache: string | null;
  rootFolderId: string;
  rootFolderName: string;
}

const DEFAULT_STATE: StoredOneDriveState = {
  version: 1,
  clientId: "",
  authority: "https://login.microsoftonline.com/organizations",
  accessMode: "read-only",
  account: null,
  encryptedTokenCache: null,
  rootFolderId: "root",
  rootFolderName: "OneDrive",
};

export class OneDriveService {
  private state: StoredOneDriveState;
  private readonly knownFolders = new Set<string>(["root"]);

  constructor(
    private readonly runtime: PythonRuntime,
    private readonly statePath: string,
  ) {
    this.state = this.loadState();
    this.knownFolders.add(this.state.rootFolderId);
  }

  private loadState(): StoredOneDriveState {
    try {
      const parsed = JSON.parse(readFileSync(this.statePath, "utf8")) as Partial<StoredOneDriveState>;
      if (parsed.version !== 1 || (parsed.accessMode !== "read-only" && parsed.accessMode !== "full")) {
        return { ...DEFAULT_STATE };
      }
      return {
        ...DEFAULT_STATE,
        ...parsed,
        clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
        account: typeof parsed.account === "string" ? parsed.account : null,
        encryptedTokenCache: typeof parsed.encryptedTokenCache === "string" ? parsed.encryptedTokenCache : null,
        rootFolderId: typeof parsed.rootFolderId === "string" ? parsed.rootFolderId : "root",
        rootFolderName: typeof parsed.rootFolderName === "string" ? parsed.rootFolderName : "OneDrive",
      };
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  private async persist(): Promise<void> {
    await mkdir(path.dirname(this.statePath), { recursive: true });
    const temporary = this.statePath + "." + randomUUID() + ".tmp";
    await writeFile(temporary, JSON.stringify(this.state, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    await rename(temporary, this.statePath);
  }

  status(): OneDriveStatus {
    return {
      configured: Boolean(this.state.clientId),
      connected: Boolean(this.state.encryptedTokenCache && this.state.account),
      clientId: this.state.clientId,
      accessMode: this.state.accessMode,
      account: this.state.account,
      rootFolderId: this.state.rootFolderId,
      rootFolderName: this.state.rootFolderName,
    };
  }

  private decryptCache(): string {
    if (!this.state.encryptedTokenCache) throw new Error("OneDrive 尚未登录。");
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("当前操作系统的凭据加密服务不可用，不能安全读取 OneDrive 登录状态。");
    }
    return safeStorage.decryptString(Buffer.from(this.state.encryptedTokenCache, "base64"));
  }

  private async saveCache(result: { tokenCache: string }): Promise<void> {
    if (typeof result.tokenCache !== "string" || !result.tokenCache) {
      throw new Error("Microsoft 登录未返回可持久化的 Token Cache。");
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("当前操作系统的凭据加密服务不可用，无法保存 Microsoft 登录状态。");
    }
    this.state.encryptedTokenCache = safeStorage.encryptString(result.tokenCache).toString("base64");
    await this.persist();
  }

  async connect(clientId: string, accessMode: OneDriveAccessMode = "read-only"): Promise<OneDriveStatus> {
    const normalizedClientId = clientId.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalizedClientId)) {
      throw new Error("Microsoft Entra Client ID 必须是有效的 GUID。");
    }
    if (accessMode !== "read-only" && accessMode !== "full") throw new Error("无效的 OneDrive 访问模式。");
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("当前操作系统的凭据加密服务不可用，OneDrive 连接已停止。");
    }
    const sameClient = this.state.clientId.toLowerCase() === normalizedClientId.toLowerCase();
    const request = {
      action: "connect",
      clientId: normalizedClientId,
      authority: this.state.authority,
      accessMode,
      ...(sameClient && this.state.encryptedTokenCache
        ? { tokenCache: this.decryptCache(), account: this.state.account ?? "" }
        : {}),
    };
    // MSAL opens the user's default browser and waits for the localhost callback.
    const result = await this.runtime.run<BridgeResult<{ connected: boolean; account: string }>>(request, 360_000);
    const keepWorkspace = sameClient && this.state.account !== null && this.state.account.toLowerCase() === (result.account ?? "").toLowerCase();
    this.state = {
      ...this.state,
      clientId: normalizedClientId,
      accessMode,
      account: result.account || null,
      encryptedTokenCache: safeStorage.encryptString(result.tokenCache).toString("base64"),
      ...(!keepWorkspace ? { rootFolderId: "root", rootFolderName: "OneDrive" } : {}),
    };
    this.knownFolders.clear();
    this.knownFolders.add(this.state.rootFolderId);
    await this.persist();
    return this.status();
  }

  async setAccessMode(accessMode: OneDriveAccessMode): Promise<OneDriveStatus> {
    if (accessMode !== "read-only" && accessMode !== "full") throw new Error("无效的 OneDrive 访问模式。");
    if (accessMode === this.state.accessMode) return this.status();
    if (accessMode === "full") {
      if (!this.state.clientId) throw new Error("请先配置 Microsoft Entra Client ID 并连接 OneDrive。");
      // Explicitly request delegated Files.ReadWrite consent in the system browser.
      return await this.connect(this.state.clientId, "full");
    }
    this.state.accessMode = "read-only";
    await this.persist();
    return this.status();
  }

  async disconnect(): Promise<OneDriveStatus> {
    this.state.encryptedTokenCache = null;
    this.state.account = null;
    this.state.rootFolderId = "root";
    this.state.rootFolderName = "OneDrive";
    this.knownFolders.clear();
    this.knownFolders.add("root");
    await this.persist();
    return this.status();
  }

  private async call<T extends Record<string, unknown>>(action: string, values: Record<string, unknown> = {}): Promise<BridgeResult<T>> {
    if (!this.status().connected) throw new Error("OneDrive 尚未连接，请先在 Agent Settings 中登录。");
    const result = await this.runtime.run<BridgeResult<T>>({
      action,
      clientId: this.state.clientId,
      authority: this.state.authority,
      accessMode: this.state.accessMode,
      account: this.state.account ?? "",
      tokenCache: this.decryptCache(),
      rootFolderId: this.state.rootFolderId,
      ...values,
    });
    await this.saveCache(result);
    return result;
  }

  async listFiles(relativePath = ""): Promise<OneDriveFolderListing> {
    const result = await this.call<{ listing: OneDriveFolderListing }>("list", { path: relativePath });
    const listing = result.listing;
    this.knownFolders.add(listing.currentFolderId);
    for (const entry of listing.entries) if (entry.isFolder) this.knownFolders.add(entry.id);
    return listing;
  }

  async setWorkspaceRoot(folderId: string, folderName: string): Promise<OneDriveStatus> {
    if (!this.knownFolders.has(folderId)) {
      throw new Error("只能将当前浏览过的 OneDrive 子文件夹设为 Workspace 根目录。请先在文件浏览器中打开该目录。");
    }
    if (!folderName.trim() || folderName.length > 255) throw new Error("无效的 OneDrive Workspace 名称。");
    const result = await this.call<{ rootFolderId: string; rootFolderName: string }>("set-root", { folderId });
    if (result.rootFolderId !== folderId) throw new Error("OneDrive 未确认所选 Workspace 根目录。");
    this.state.rootFolderId = result.rootFolderId;
    this.state.rootFolderName = result.rootFolderName;
    this.knownFolders.clear();
    this.knownFolders.add(folderId);
    await this.persist();
    return this.status();
  }

  async readFile(relativePath: string): Promise<string> {
    const result = await this.call<{ contentBase64: string }>("read", { path: relativePath });
    return Buffer.from(result.contentBase64, "base64").toString("utf8");
  }

  async searchFiles(query: string): Promise<unknown[]> {
    const result = await this.call<{ results: unknown[] }>("search", { query });
    return result.results;
  }

  async writeFile(relativePath: string, content: string): Promise<string> {
    if (this.state.accessMode !== "full") throw new Error("OneDrive 当前是 Read-only 模式，不能修改文件。");
    if (Buffer.byteLength(content, "utf8") > 256 * 1024) throw new Error("OneDrive 文件内容不能超过 256 KB。");
    const result = await this.call<{ saved: boolean; name: string; size: number }>("write", {
      path: relativePath,
      contentBase64: Buffer.from(content, "utf8").toString("base64"),
    });
    return JSON.stringify({ saved: result.saved, name: result.name, size: result.size });
  }
}

let activeConnector: OneDriveService | null = null;

export function setOneDriveConnector(connector: OneDriveService): void {
  activeConnector = connector;
}

export function getOneDriveConnector(): OneDriveService | null {
  return activeConnector;
}
