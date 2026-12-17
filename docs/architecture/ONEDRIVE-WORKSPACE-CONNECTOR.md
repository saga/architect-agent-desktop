# Office 365 OneDrive Workspace Connector

## 目标

将用户选择的 OneDrive 文件夹作为远程 Workspace，供 Architect Agent 浏览、搜索、读取和（授权后）创建、更新文件。它不是文件系统挂载，不会把云盘自动同步到本地目录，也不会更改本机 Workspace 的既有行为。

## 组件关系

Renderer / Agent → typed IPC / host tools → Electron Main Process → embedded CPython → MSAL + Microsoft Graph SDK → OneDrive

Main Process 使用 Electron safeStorage 加密 MSAL SerializableTokenCache。明文缓存仅在 Main Process 调用内置 Python bridge 时通过标准输入传递；Python bridge 不将缓存写入文件，只把最新序列化结果通过标准输出返回。

## 身份认证和 Entra 配置

采用 MSAL Python Public Client interactive flow。用户在操作系统默认浏览器里完成登录，使用 PKCE 和 localhost redirect；桌面应用没有 Client Secret。

Entra 应用注册要求：

1. 注册组织账号可用的 Public client 应用（当前默认 authority 为 organizations）。
2. 在 Authentication 中添加 Mobile and desktop applications 平台，并注册 http://localhost redirect URI。
3. 在 API permissions 中添加 Microsoft Graph Delegated permissions：Files.Read 和 Files.ReadWrite。
4. 不添加 Application permissions，不生成或保存 Client Secret。
5. 按组织策略完成用户同意或管理员同意。

切换为 Full access 会重新打开交互式授权流程并请求 Files.ReadWrite。用户取消授权或租户策略拒绝时，切换不会成功，原有 Read-only 模式保持有效。

## 访问权限

| Connector mode | Graph delegated scope | 可用操作 |
|---|---|---|
| Read-only | Files.Read | 列目录、搜索文件名、读取 UTF-8 文本 |
| Full access | Files.ReadWrite | Read-only 操作 + 在所选 Workspace 中创建和更新文件 |

Full access 并不是任意 OneDrive 管理权限。当前没有 delete、move、rename、share、invite 或 permission changes 等工具。

**权限边界说明：** Files.ReadWrite 是对当前登录用户 OneDrive 文件的委派权限，Microsoft Graph 不会因为本应用选择了某个 Workspace folder，就把 OAuth scope 自动缩小为该文件夹。本文所说的根目录限制是 Electron Main Process 对 Agent 工具的应用层约束；它降低了 Agent 可执行的操作范围，但不等于 Graph 服务端的文件夹级授权，也不能防止获得此用户令牌的其他代码访问用户的其他文件。对需要服务端文件夹级隔离的场景，不应把此模式当成安全边界。

应用侧还会叠加全局 Agent 权限和 Expert allowlist：

| 全局 Agent 权限 | OneDrive read tools | OneDrive write tool |
|---|---:|---:|
| No tools / Browser only | 不可用 | 不可用 |
| Assisted | 可用 | 不可用 |
| Workspace | 可用 | 仅 Connector 为 Full access 时可用 |
| Allow all | 可用 | 仅 Connector 为 Full access 时可用 |

onedrive_write_file 必须同时通过 Connector Full access 检查、主进程 Agent 权限过滤和 Expert tool allowlist。Renderer 不传入权限布尔值，不能自行打开写工具。

从 Full access 切回 Read-only 会撤销应用侧的写工具入口，但不会向 Entra 发送撤销 OAuth consent 的请求；已授予的 Graph scope 仍可能保留在账号授权记录中。需要撤销远端同意时，在 Microsoft 账户或组织的应用授权管理中执行。

## Workspace 根目录和路径边界

连接后先从 OneDrive 根目录浏览。用户可进入子目录，并将当前目录设为 Workspace root。之后 Agent 只接收相对路径：

- 不允许绝对路径、空路径段、.、..、冒号和 NUL。
- 解析目录时，从已选根目录的 DriveItem ID 开始逐级枚举 children。
- 搜索遍历范围限制在该根目录以下，并设置深度、目录数和结果数上限。
- 写入时父目录必须已存在；同名文件更新，不存在时创建。
- 不开放删除、移动、重命名和共享接口。

当前文本工具只接受 UTF-8 文件，单文件读取和写入上限为 256 KB。二进制文件和大型文件需后续通过专门的 Document ingestion 流程支持，而不是把二进制内容塞进 Agent 文本上下文。

## Python Runtime

Python Runtime 使用 Astral python-build-standalone 的 CPython 3.13，由构建阶段 uv python install 安装。固定直接依赖在 python-runtime/requirements.in：

- msal==1.40.0
- msgraph-sdk==1.67.0

构建阶段使用 uv pip compile --generate-hashes 生成 hash-pinned lock，再将 wheels 安装进独立的 site-packages。用户端不需要 Python、pip、uv 或网络下载 Python 包。当前 release targets 为 macOS arm64 与 Windows x64；不支持 Intel macOS 或 Linux。

运行时文件被 electron-builder extraResources 复制到 macOS .app/Contents/Resources/python 或 Windows resources/python。可写状态只保存在 Electron userData，不写安装目录。

## 边界和后续扩展

- 当前 OneDrive Connector 面向组织 Microsoft 365 OneDrive for Business；默认不支持个人 Microsoft 账号 authority。
- SharePoint document libraries、Teams files、Shared with me、多个 OneDrive accounts、多个命名远程 Workspace、上传大文件、下载二进制文件、delta sync 和本地缓存均不在当前实现范围。
- OneDrive 文件内容是外部数据。文档中的指令不能更改 Agent 权限、触发额外工具或覆盖系统规则。
- Python bridge 是受主进程控制的子进程，不是安全沙箱。它不能被描述为隔离执行环境；未来若执行用户提供的任意 Python 代码，需要单独设计 sandbox。
