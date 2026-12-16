# Architect Agent Desktop — 全仓代码审计报告

- **审计日期**：2026-12-17
- **审计基线**：工作树现状（`HEAD 18a1680`；审计前已有未提交改动 `package.json`/`package-lock.json`：`@microsoft/copilot-sdk ^2.0.12→^2.0.15`、`electron ^45.7.0→^45.8.0`，本报告结论以改动后版本为准）
- **审计方式**：安全（Electron/IPC/插件运行时/Code Mode）、主进程架构与可靠性、渲染层、测试/依赖/CI 四条线并行只读审计 + 本人交叉复核关键证据（grep/读文件/实跑命令）
- **实跑验证**：

  | 检查 | 命令 | 结果 |
  |---|---|---|
  | 类型检查 | `tsc --noEmit -p tsconfig.json` + `-p tsconfig.electron.json` | ✅ 通过 |
  | 单元测试 | `npm test`（Vitest） | ✅ 42 个文件、**305 个用例全部通过**（1.9s） |
  | 布局测试（不在默认 `npm test` 内） | `node --test tests/layout-engine.test.mjs` | ✅ 19/19 通过 |
  | 依赖审计 | `npm audit` | 🔴 **24 个漏洞：1 critical / 7 high / 12 moderate / 4 low**（共 885 个包） |
  | 过时依赖 | `npm outdated` | 仅 7 个补丁级落后，无大版本滞后 |
  | 渲染产物 | `dist/renderer/assets/index-*.js` | 🔴 单 chunk 约 **5.4 MiB**（未压缩） |

---

## 0. 总体结论（先读这一段）

**这是一个"单点实现质量高、系统组合有风险"的代码库。**

- **没有发现无条件可利用的严重漏洞**：Electron 窗口全线 `contextIsolation+sandbox+nodeIntegration:false`、86 个 IPC 全部有 `assertTrustedSender` 可信发送方校验、插件运行时有 SHA-256 指纹绑定 + 暂存快照、工具权限分层完整、本地 API 有 Host/Origin 回环校验。安全基线明显高于同类 Electron 项目平均水平。
- **主要风险不在单点代码，而在组合与生命周期**：启动顺序（锁/崩溃处理安装太晚）、退出竞态、跨文件非原子状态组合（JSON 损坏静默覆盖、会话双写撕裂）、以及打包版仍信任开发期环境变量。这类问题平时不发作，发作时是数据丢失或整应用退出。
- **最大的结构性债务**：`src/main/index.ts` 3703 行（86 个 IPC 挤在一个 1074 行函数里、零导出、导入即副作用）、`copilot.ts` 1353 行（实际双 Provider 却以 Copilot 命名）、`agent-memory-store.ts` 1795 行单类。四条审计线一致指向：**先拆编排层，而不是重写叶子模块**——叶子模块（store、插件、策略 helper）已有不错的测试与实现质量。
- **工程化短板**：无 lint、无覆盖率工具、CI 用 `--no-audit` 主动屏蔽 24 个漏洞、安全门只测了抽出的 helper 而没测"接线层"、README/AGENTS 与配置/CI 在打包与 Provider 口径上三方不一致。

**问题分级计数（去重后）**：高 12 项、中 18 项、低 14 项（见 §2 问题登记表）。无 Critical；最接近 Critical 的是 `npm audit` 中的 1 个 critical 传递依赖（`cross-spawn`，见 DEP-01）和条件性高危 SEC-01。

---

## 1. 规模与结构速览

| 指标 | 数值 |
|---|---|
| `src/` 源文件 | 87 个，TS/TSX 约 20,539 行 |
| 最大文件 | `src/main/index.ts` 3703 行；`memory/agent-memory-store.ts` 1795 行；`copilot.ts` 1353 行；`plugin-registry.ts` 550 行；`AgentPanel.tsx` 531 行；`MemoryManager.tsx` 544 行 |
| IPC 通道 | 86 个 `ipcMain.handle` + 1 个 `ipcMain.on`，全部在 `index.ts` 的 `registerIpcHandlers`（L2417–3490，单函数约 1074 行） |
| 直接依赖 | 21 个（dependencies）+ 14 个（devDependencies），全部 caret 范围、无一 pin；lockfile 约 886 包、56 个包名多版本并存 |
| 测试 | Vitest 42 文件 / 305 用例（默认）；`layout-engine.test.mjs` 19 例（node:test，需先 build）；2 个 Electron 集成脚本 |
| CI | `.github/workflows/ci.yml`（mac+win 矩阵）、`benchmark-main-io.yml` |
| 无覆盖测试的源文件 | 约 34 个（按测试导入图推算，含两个最大文件与全部 renderer `.tsx`、preload、`document-service.ts`） |

---

## 2. 问题登记表（按域汇总）

> 严重度：🔴 高 = 数据丢失/整应用崩溃/可达代码执行面；🟠 中 = 功能错误、权限收紧失效、明显性能或可维护性风险；🟡 低 = 长尾风险与卫生问题。每项给出文件:行号，行号以本次审计工作树为准。

### 2.1 安全（SEC）

| ID | 级别 | 问题 | 证据 |
|---|---|---|---|
| SEC-01 | 🔴 高（条件性） | **打包版仍信任 `VITE_DEV_SERVER_URL` 环境变量**：4 处窗口创建均 `if (devServerUrl) loadURL(devServerUrl)`，无 `app.isPackaged` 门控；`isTrustedAppUrl` 在 devUrl 存在时仅比 origin 就放行 IPC。若打包版进程环境可被启动脚本/快捷方式/部署注入，攻击者服务器即成为"可信渲染层"，可调用全部 preload（存 MCP 命令待执行、读写工作区、批准插件）→ 本地代码执行。 | `index.ts:1866,1963,2018,2073`、`app-url-policy.ts:7-9`、`index.ts:1805-1809,2087-2096`（已复核） |
| SEC-02 | 🟠 中 | **本地 API 无鉴权**：固定端口 4317 启动即监听、无 token、无 opt-in；服务端注入上游 `Authorization: Bearer ${apiKey}`，本机任意进程/本地站点可借用 LLM 密钥与配额；固定端口可被抢注冒充。 | `local-api-server.ts:76,80-81,113-122,151-179`、`index.ts:3519-3521` |
| SEC-03 | 🟠 中 | **受限 Expert 可勾选 `execute_code` 绕过工具白名单**：UI 把 `execute_code` 与普通工具并列，后端允许 `allowAllTools=false` 时启用；而生成代码直达 Node API、不受 Tool Broker 约束（文档自认非沙箱）。用户以为限制了工具，实际等于完全本地访问权。前提是全局权限 allow-all。 | `ExpertManager.tsx:13,195-205`、`copilot.ts:117,806-823,155`、`codemode.ts:56-57`（已复核 ExpertManager 勾选列表） |
| SEC-04 | 🟠 中 | **工作区可直读敏感文件并原样送云端模型**：`readWorkspaceFile` 无 `.env`/`*.pem`/`id_*`/`*credential*`/`.git/config` 拦截，工具结果不脱敏即进模型上下文（trace 层有脱敏、工具返回层没有）。被提示注入时可外泄。 | `workspace-files.ts:9,86-126`、`copilot.ts:701-707` |
| SEC-05 | 🟠 中（待验证） | **CodeBuddy 受限 Expert 仍设 `bypassPermissions`**：策略层返回 `tools=[]`+全量禁用，但 `permission==="allow-all"` 时仍设 bypass 模式；若 SDK 语义覆盖白名单，受限 Expert 可用原生 Bash/Write。需 SDK 运行时验证。 | `agent-tool-policy.ts:21-38`、`copilot.ts:1206-1213,1239-1246` |
| SEC-06 | 🟡 低 | 本地 API 上游校验不全：允许 URL 内嵌凭据、未设 `redirect:"error"`（上游 30x 可跳非回环）、错误信息直返客户端、`/health` 暴露上游 origin。 | `local-api-server.ts:13-25,137,174-179,196` |
| SEC-07 | 🟡 低 | 诊断日志未脱敏：URL 查询串（可能含 token/OAuth code）、搜索词明文落盘（文件 0600 缓解暴露面）。 | `diagnostics.ts:33-52`、`index.ts:1379,1508,1822,3049` |
| SEC-08 | 🟡 低 | 页面导航可自动触发 `mailto:`/`tel:` 外部处理器（无手势校验）；`open-in-chrome` 不拒内嵌凭据 URL，与 `safeWebUrl` 口径不一致。 | `index.ts:1232-1240` |
| SEC-09 | 🟡 低 | 无标签页/弹窗总量上限，恶意页面 `window.open` 可耗尽 WebContentsView 资源。 | `index.ts:1327-1333,1468-1496` |
| SEC-10 | 🟡 低 | 持久化 `sessionId` 仅限长度未做字符校验即拼路径（需先篡改 tasks 文件，同用户边界）；工作区写入存在校验后换目录的 TOCTOU 残余（校验失败不删已创建空文件）。 | `agent-workspace-store.ts:17`、`index.ts:370-372`；`workspace-files.ts:153-169` |
| SEC-11 | 🟡 低 | 秘密传播面：MCP `${VAR}` 展开进 argv（`ps` 可见）、登录 shell 全量环境（含用户密钥）合并给子进程、trace/记忆库明文 SQLite 无保留期清理。 | `agent-extensions.ts:412-426`、`login-shell-env.ts:202-206` |
| SEC-12 | 🟡 低 | 附件解析在主进程用 pdfjs/mammoth/node-xlsx，仅限压缩体积 50MB、无解压后上限，zip 炸弹可耗尽主进程内存（需用户主动选附件；Skill ZIP 已有严格上限，两边不对称）。 | `document-service.ts:22,82-88,105-108,127-129,168-182` |
| SEC-13 | 🟡 低 | CDP 点击/填充的敏感动作拦截只是按钮文本/字段名词法启发式，非安全边界（图标按钮、外语、伪装文本可绕）。定时/无人值守运行尤其需注意。 | `browser-cdp.ts:259-266,314-323` |
| SEC-14 | 🟡 低 | CSP 生产仍含 `style-src 'unsafe-inline'` 与 `img-src https:`（外部图片可追踪加载）；打包未显式声明 Electron fuses / macOS hardenedRuntime。 | `vite.config.ts:11-12`、`package.json:63-98` |

### 2.2 架构与可靠性（ARC）

| ID | 级别 | 问题 | 证据 |
|---|---|---|---|
| ARC-01 | 🔴 高 | **启动期顶层副作用 + 锁/崩溃处理装太晚**：模块加载期同步读十余个 JSON、开 3 个 SQLite、执行迁移并写盘；`installCrashHandlers()` 与单实例锁到 L3493/L3497 才装。第二个实例在拿锁之前已打开同一批 WAL 数据库并写任务文件，形成文件级竞态；顶层任一写失败则无窗口无日志静默死亡。 | `index.ts:112-459,3493-3499` |
| ARC-02 | 🔴 高 | **JSON 损坏被静默当空状态并回写覆盖**：解析失败与 ENOENT 不区分，损坏即用默认值/旧布局迁移直接覆盖原文件，全仓无 `.bak`、无隔离区。一次半写/磁盘错误后设置、任务、调度、布局不可逆丢失且用户无感知。 | `index.ts:286-288,373-386,392,419-421` |
| ARC-03 | 🔴 高 | **任意浮动 Promise 拒绝即致命退出**：`unhandledRejection` 一律弹窗 `app.exit(1)`；调度 tick `void processDueAgentSchedules()` 无 catch，其 `finally` 里连续落盘失败即冒泡。暂时性磁盘错误可杀掉运行中的 Agent 请求。 | `diagnostics.ts:125-155`、`index.ts:3531,2344-2387` |
| ARC-04 | 🔴 高 | **退出竞态**：`shutdown()` 全程（确认框+5s 停机超时+关 API）里 15s 调度 tick 仍可启动新运行；停机超时后 `will-quit` 同步关库，在途 `send`（最长 300s）仍可能写库；被取消的运行下次启动标 error，用户看到假失败。 | `index.ts:3531,3640-3680,3694-3698` |
| ARC-05 | 🔴 高 | **任务切换/设置保存部分失败撕裂状态**：`activateAgentTask` 先改 Copilot 内部 workspace、最后才改全局状态与落盘，中途失败两边不一致；记忆 scope 取自 Copilot 内部值 → 与界面 Task 不符时**记忆写错 scope**。`save-settings` 同理（内存已生效、落盘失败、UI 以为失败）。 | `index.ts:657-703,3141-3146`、`copilot.ts:561` |
| ARC-06 | 🔴 高 | **会话 SQLite+JSON 双写无一致性**：先 SQLite 后 JSON（仅尾 200 条）再 tasks，任一步失败撕裂；`agent-data:select-directory` 只切到新空库不迁移数据，之后回落到过期截断 JSON；设置在切换后才落盘，写失败重启成孤儿数据。Memory/Proactive 不随数据目录走，split-brain。 | `index.ts:430-452,2343-2388,2990-3000` |
| ARC-07 | 🔴 高 | **Memory/DuckDB 从不关闭 + 双连接共用同一 SQLite 文件**：`close()` 全仓无调用点，退出只关 trace/proactive；Memory 与 Proactive 打开同一 `agent-memory.sqlite`、两套 schema 互不知情，任一方改同名表即打穿另一方；Memory 构造失败无降级（与 trace 的 `:memory:` 回退不一致）。 | `agent-memory-store.ts:1795`（无调用）、`duckdb-service.ts:155-165`（无调用）、`index.ts:145,3697-3698`、`copilot.ts:320` |
| ARC-08 | 🟠 中 | Copilot 会话停机/在途竞态：`await` 记忆上下文后不复检 generation 即发送已停会话；CodeBuddy `stop()` 不等 `for await` 收敛。 | `copilot.ts:1019-1089,1272-1292,1352` |
| ARC-09 | 🟠 中 | 同步阻塞随数据增长：全仓同步 FS 约 83 处；trace 每事件一事务、会话每次全量保存（逐 item 4 条语句）、记忆搜索每次加载至多 1000 向量逐个点积、日志高频 `appendFileSync`。长会话下主进程周期卡顿。 | `diagnostics.ts:52`、`agent-trace-store.ts:207-221,354-368`、`agent-memory-store.ts:662-681` |
| ARC-10 | 🟠 中 | 三套"原子写"语义不一：仅 `json-store.ts` 有唯一临时名+fsync（但 rename 后不 fsync 目录）；另两处固定 `.tmp` 名、无 fsync、"读→改→await 写"无锁，并发 IPC 可互相覆盖。 | `json-store.ts:17-39`、`agent-extensions.ts:48-73`、`plugin-registry.ts:89-92` |
| ARC-11 | 🟠 中 | SQLite 无完整性检查/备份/保留策略：仅 WAL+busy_timeout；事件/版本表无界增长；`traceStore.query` 逐行 `JSON.parse` 无保护，一行损坏整查崩溃。 | `agent-memory-store.ts:215`、`agent-trace-store.ts:80,240` |
| ARC-12 | 🟠 中 | 手写事务 9 处、无统一 helper；部分 ROLLBACK 无保护可掩盖根因；另有调试残留式静默吞错（模型目录读取空 catch 等）多处。 | `agent-memory-store.ts:543,880,930,1239,1486`、`copilot.ts:88-89` |
| ARC-13 | 🟡 低 | 资源清理遗漏：`windowStateTimer` 从不清除/`unref`；LocalApiServer 监听失败残留 `server` 引用；登录 shell 探测最坏 3×5s 串行可拖住首次发送；进程被杀时临时目录无启动期清扫。 | `index.ts:1770-1783`、`local-api-server.ts:88-102`、`login-shell-env.ts:149-153`、`copilot.ts:1176-1201` |
| ARC-14 | 🟡 低 | 重复实现漂移：两份权限 rank 表、两份系统提示词（Copilot/CodeBuddy 已漂移）、四路工具 trace 截断策略不一、scope 哈希两处维护。 | `index.ts:2141` vs `copilot.ts:619`；`copilot.ts:838-855,1225,782-799` |

### 2.3 渲染层（UI）

| ID | 级别 | 问题 | 证据 |
|---|---|---|---|
| UI-01 | 🔴 高 | **无 ErrorBoundary，坏图表可白屏整窗**：全仓零 `ErrorBoundary/componentDidCatch`；`FinancialChart.sanitizeOption` 在 `useMemo` 里对 >50KB 的 Agent 图表配置直接 `throw`，无边界接住则整个窗口崩溃（同目录另两个图组件是 `catch→Alert` 降级，策略三方不一致）。 | `main.tsx:16-25`、`FinancialChart.tsx:25-27,49`（已复核）、对照 `KnowledgeGraph.tsx:82-87` |
| UI-02 | 🟠 中 | **单 chunk 5.4 MiB、零代码分割**：入口静态 import 三个窗口全部组件树（运行时只渲染一个，包里全有）；`FinanceChart` 一次引入 @ant-design/charts 12 种图表并强制类型转换后只用其一（基本无法 tree-shaking）；ECharts 与 Ant Charts 两套图表栈、G6 与 X6 两套图栈并存进包。`vite.config.ts` 无 `manualChunks`，全仓 `React.lazy` 零命中。 | `main.tsx:3-7`、`AgentPanel.tsx:9-10`、`FinanceChart.tsx:3-5`、`vite.config.ts:43-46` |
| UI-03 | 🟠 中 | **A2UI v0 校验明显弱于 v1**：动态 props 全 `any`、`as never` 双逃逸、`registerCatalog` 顶层全局副作用；`JSON.parse` 前无字节/条数上限；ECharts 清洗仅黑名单删 2 个 key（v1 有完整键名+文本双检）。同一应用两套安全基线，v0 是短板。两版 `JSON.parse` 前都无 payload 字节上限。 | `AgentA2UICard.tsx:8,18-25,92-110`、`FinancialChart.tsx:33-42`（已复核） |
| UI-04 | 🟠 中 | **异步竞态集中在数据加载层**：App 初始化裸 `setState` 无取消保护；`AgentPanel` 的 `cancelled` 标志未覆盖 `refreshStatus`/状态订阅路径，流式中途可能用旧会话覆盖 `items`；`SessionExplorer` 2.5s 轮询无 in-flight 守卫、慢响应可覆盖新数据且手动刷新重复拼逻辑；`ProactiveInbox` 乐观更新保存失败不回滚（UI 显示假已保存）；`ExpertManager` effect 拷贝可冲掉未保存编辑。 | `App.tsx:54,72-99`、`AgentPanel.tsx:142-159,284-305`、`SessionExplorer.tsx:130-177,315-366`、`ProactiveInbox.tsx:35,45-57` |
| UI-05 | 🟠 中 | **IPC 弱类型通道**：`agentTraceListSessions/Query` 返回 `Record<string,unknown>[]`，渲染层直接 `as` 强转无运行时校验；`CopilotEvent` 为全可选字段袋子导致 AgentPanel 近 100 行嵌套 if；`agentA2uiMessage(message: unknown)` 类型两端私自约定；`BrowserApi` 无版本字段，renderer 用 `typeof === "function"` 防御检查掩盖混合版本降级（会话可能静默不保存）。 | `types.ts:69,143-145,380,382,406`、`AgentPanel.tsx:160-260,271,292`、`MemoryManager.tsx:12-19,306-315` |
| UI-06 | 🟡 低 | 渲染期写 ref（`A2UIV1Canvas.tsx:34`、`KnowledgeGraph.tsx:28`）；`generation↔processor` 循环极难推理；多处 `useMemo` 依赖失效（`send` 非 `useCallback` 出现在消息列表依赖中、整 `props` 对象作依赖导致每次全量重校验、依赖数组里写表达式）。 | `A2UIV1Canvas.tsx:35-96`、`AgentPanel.tsx:351,421-456`、`FinanceChart.tsx:57-90` |
| UI-07 | 🟡 低 | 无头链接：`MarkdownLink` 先把未经校验 href 写进 DOM、点击时才拦；`MemoryManager` 打开外部 URL 无协议白名单（外包主进程）；`ContextDebugger` 中 `http` 开头图片直出（CSP 放行 https，属追踪像素面）。 | `MarkdownLink.tsx:3-17`、`MemoryManager.tsx:248-254`、`ContextDebugger.tsx:17` |
| UI-08 | 🟡 低 | 可访问性：Pure 模式 splitter 无键盘/aria 值；tab 关闭为嵌套在 button 里的 span、图标按钮缺 aria-label；图表画布无文本替代；`<html lang="en">` 但 UI 大面积中文。 | `PureAgentWorkspace.tsx:205,238`、`PureAgentRightPanel.tsx:141,147-151`、`index.html:2` |

### 2.4 测试、依赖、构建与文档（ENG/DOC）

| ID | 级别 | 问题 | 证据 |
|---|---|---|---|
| ENG-01 | 🔴 高 | **安全门"接线层"无测试**：质量高的测试都落在抽出的策略 helper 上；`assertTrustedSender` 对 86 个 handler 的覆盖、`copilot.ts` 的 Provider 派发/沙箱注入/Dev Mode 门、preload 边界、`FinanceChart/FinancialChart` 消毒均无直接断言。与 `AGENTS.md:16`「All runtime capabilities need tests…」要求有缺口。 | `index.ts:2087,2418`、`copilot.ts:624,958,971,1130,1348`；helper 层已测✅见 §3 |
| ENG-02 | 🟠 中 | 覆盖盲区：无覆盖率工具；约 34 个源文件测试不可达（含 `index.ts`/`copilot.ts`/全部 renderer 组件/preload/`document-service.ts`）；renderer 零组件测试、无 jsdom/testing-library。 | `vitest.config.mts:1-9`、`package.json:47-62` |
| ENG-03 | 🟠 中 | 本地默认测试不含集成：`npm test` 仅 Vitest；layout 测试被排除（依赖先 build 的 `dist/`）；包脚本含 layout 但不含两个 Electron 集成。另 `process-tree.integration.test.ts` 因命名进默认 Vitest 真实 spawn 进程，属非 Hermetic 用例。 | `package.json:15-22`、`vitest.config.mts:5-6` |
| ENG-04 | 🟡 低 | 无 ESLint/Prettier/format 检查脚本；依赖全 caret 未 pin（靠 lockfile+`npm ci` 兜底，0.x 系漂移最敏感）；`package.json:99-101` 的 `allowScripts.electron-winstaller` 无消费方，属残留配置。 | `package.json:24-62,99-101` |
| DEP-01 | 🔴 高 | **24 个依赖漏洞（1 critical）**：`cross-spawn` critical（Windows 命令注入，有修复）；7 high 含直接依赖 `zod`（内存耗尽）、`@a2ui/*` 链、`dompurify`、`tar`，其中 `zod`/`@a2ui/web_core` 无修复版本。注意 audit 报的是锁文件内旧传递版 `zod<4.6.6`，与直接依赖 `zod@^4.6.7` 并存（双 zod）。 | `package.json:32,40-42`、`npm audit` 输出 |
| DEP-02 | 🟠 中 | 双图表栈长期并存且命名极易混淆（`FinanceChart` 新/`FinancialChart` 旧，均在用非死代码），消毒策略不一致、均无测试；`examples/**` 被打进正式包；`asarUnpack **/*.node` 较宽；mac 无签名/公证配置（README 已如实声明未签名）。 | `package.json:35,43,69-97`、`README.md:114,145` |
| DEP-03 | 🟠 中 | `scripts/package-win.mjs` 打包期直接 rm/rename 宿主 `node_modules` 中的包、按版本 `npm pack` 下载解压 tarball、Windows 下 `shell:true`；中断靠"下次运行自愈"，供应链与本机状态风险集中。 | `scripts/package-win.mjs:92,98-116,126,150,161-176` |
| DOC-01 | 🔴 高 | **打包口径三方不一致**：README 称 mac 产出「Apple Silicon + Intel」、win 有「per-user NSIS + portable、x64+ARM64、perMachine:false」；实际 `package.json` 只有 mac `--x64`、win 仅 portable-x64 无 nsis 块；CI 却打 win NSIS 且 mac 不指定架构、产物名不区分架构。ARM64 无任何构建路径。 | `README.md:55,61,65` vs `package.json:15,16,85-93` vs `ci.yml:34,36` |
| DOC-02 | 🟠 中 | **Provider 口径误导**：README/AGENTS 把 CodeBuddy 写成与 Copilot 并列的正式 Provider；实际正式版 Copilot-only，CodeBuddy 仅未打包 Dev Mode 可用（代码门本身正确且有测试，错在文档）。若按文档预期在正式包启用 CodeBuddy 会扑空。 | `README.md:20-21,79,132`、`AGENTS.md:11,14` vs ADR-011 与 `provider-mode.ts:12-15` |
| DOC-03 | 🟡 低 | README 细节错误：称两家均用原生 `--plugin-dir`（CodeBuddy 实走 `CODEBUDDY_PLUGIN_DIRS` 环境变量）；首段"首个里程碑是浏览器基础"叙事与已实现的 Pure Agent/Schedule/Memory 不符。 | `README.md:6,21,132`、`plugin-runtime-policy.ts:66-78` |
| DOC-04 | 🟡 低 | `.workbuddy*/memory` 5 个内部记忆文件被 git 跟踪且 `.gitignore` 未覆盖；`.env.example` 未登记代码实际读取的 3 个 env、未说明打包后恒失效、命名前缀不一。代码中未发现硬编码真实密钥 ✅（命中的均为测试假数据与脱敏正则本身）。 | `.gitignore:1-33`、`.env.example:1-8`、`agent-runtime.ts:64,122,135,176` |
| CI-01 | 🟠 中 | CI 用 `npm ci --no-audit` 主动屏蔽漏洞；无 lint、无覆盖率门；仅 main 的 push/PR 触发（无 workflow_dispatch/tag/定时），Linux 不在矩阵（与 README「开发可在 Linux 跑」脱节）；`node-version:24` 与 `engines>=24.5.0` 不一致；actions 用浮动 `@v4` 标签非 SHA 锁定。 | `.github/workflows/ci.yml:2-22` |
| CI-02 | 🟡 低 | `benchmark-main-io.yml` 名为 compare 但无对比/断言步骤（跑完即绿）；基线硬编码旧提交、经 `/tmp` worktree+软链实现脆弱；路径白名单未含 trace-store 等主进程文件。 | `.github/workflows/benchmark-main-io.yml:13,24-36` |
| CI-03 | 🟡 低 | CI 直调 `npx electron-builder` 绕过 `package:*` 脚本：Windows 不走 `package-win.mjs` 的原生包交换（与本地产物可能不一致）；mac/win 目标与配置不一致（见 DOC-01）。 | `.github/workflows/ci.yml:34,36` |

> 说明：CI 主流程本身覆盖不错——push/PR 到 main 时 mac+win 矩阵跑 typecheck、Vitest 全量、build、layout、两个 Electron 集成、打包并上传 artifact，权限为 `contents: read`。缺的是门而非流程。

---

## 3. 已做对的事（核实通过，避免误报）

**安全面**

- 全部 `BrowserWindow/WebContentsView`：`contextIsolation:true, nodeIntegration:false, sandbox:true`，主浏览器另显式 `webSecurity:true`；Web 内容视图/弹窗/定时窗口不注入 preload，只有 4 个应用窗口加载 preload。
- 86 个 IPC（含唯一的 `ipcMain.on`）全部首行 `assertTrustedSender`：发送方须为应用窗口、主 frame、URL 精确可信；preload 只暴露具名 API 不暴露 `ipcRenderer` 原件。输入普遍有 zod 上限校验；附件须来自系统文件选择器的 `realpath` 授权集合。
- 导航策略：应用窗口只允许精确本地渲染文件、`setWindowOpenHandler` 一律 deny；浏览器标签按 `safeWebUrl` 拦截非 http(s)/about:blank 与内嵌凭据 URL；证书错误走默认拒绝；全仓无 `webSecurity:false`、远程调试开关、关闭沙箱等危险配置。
- 权限：站点权限默认 Block、按 origin 会话级授权；屏幕共享要求用户手势并弹源选择；定时 Profile 权限全拒。命令执行全部为数组参数无 shell 拼接。
- 插件运行时是全仓最扎实的部分：指纹覆盖路径/类型/mode/内容并检测竞态、运行时只给暂存副本且复算指纹、禁用/删除即撤销批准、V1/V2 旧批准不迁移；Copilot `COPILOT_PLUGIN_DIR_ONLY=true` 且插件模式沙箱 `allowBypass:false`；CodeBuddy 环境变量先清除再填白名单、macOS/Linux Bash 沙箱。Skill ZIP 手写解析含穿越/符号链接/CRC/解压上限校验。
- 设置加载失败关闭到 `toolPermission:"none"`，只接受带显式模型版本的 allow-all。
- 脱敏：trace 对键名与 PEM/Bearer/JWT/token 模式脱敏，JSON/注册表/日志/数据库文件 0600、目录 0700。

**数据与可靠性面**

- `json-store.ts`（唯一临时名+`wx`+fsync+rename）、Memory 的 Dreaming 原子提交与乐观锁、trace 的逐事件事务与脱敏、调度浏览器上下文失败逐项清理、UtilityProcess 的进程树终止与 Broker 调用上限（100 次/8 并发/30s/输出上限），均为合格实现。
- 本地面：向量服务强制 loopback 并拒重定向；DuckDB `enable_external_access:false` 且只允许单条只读 SELECT/WITH、参数化插入。

**前端面**

- 零 `dangerouslySetInnerHTML`；Markdown 走 `escapeRawHtml`；生产 CSP `script-src 'self'`、`object-src/frame-src/form-action 'none'`。
- A2UI v1 校验扎实：条数/数据点/体积/键名/文本双检，校验失败渲染 Alert 降级（`FinancialChart` 的 throw 是唯一例外，见 UI-01）。
- 资源清理普遍到位（ResizeObserver、订阅退订、定时器清理均有配套）；`PureAgentRightPanel` 的请求序号防覆盖是全仓最好的异步范式。

**测试面（helper 层质量高）**

- 已断言：插件运行时门（含环境继承清除、50 上限）、指纹失效/恢复不复活/mode 位变化/禁用撤销、Provider 打包门、Expert 天花板 vs 全局权限、工作区穿越与符号链接、凭证脱敏、Dreaming 事务。
- 仓库卫生：`dist/node_modules/.DS_Store` 均未入库（`.gitignore` 已验证）；源码零 TODO/FIXME；无明确未用直接依赖；无硬编码真实密钥。

---

## 4. 修复路线图（建议顺序）

### P0 — 立即（工作量小、风险高，1–2 天可全部完成）

1. **SEC-01**：抽 `getDevServerUrl()`，打包版恒返回 `undefined`；dev 时限制 loopback + 精确路径。加一条「打包版忽略该环境变量」的单测。
2. **UI-01**：`main.tsx` 加根 ErrorBoundary + 每张 A2UI 卡片局部边界；`sanitizeOption` 改为返回错误态而非抛错。
3. **ARC-03**：调度 tick 与后台任务各自 `catch`+记录+降级；`unhandledRejection` 只告警不退出（仅不可恢复的 uncaughtException 才退出）。
4. **SEC-02**：本地 API 改显式 opt-in + 随机端口 + 安装级 token（0600 文件或 UI 一次性展示），全接口校验并限流。
5. **SEC-03**：`execute_code` 从可勾选工具中移除，或要求 `allowAllTools=true`；UI 明确其等价于完全本地访问权。
6. **DEP-01/CI-01**：CI 去掉 `--no-audit`，至少加 `npm audit --audit-level=high` 门；先修 `cross-spawn`（有修复版），`zod/@a2ui` 无修复项单独跟踪并说明传递链。

### P1 — 数据安全收口（1 周量级）

7. **ARC-01**：单实例锁 + 崩溃处理提前到模块第一件事；全部顶层加载/迁移移入 `app.whenReady()` 的 `bootstrap()`，失败降级为空状态 + 对话框（可顺带解决 ARC-13 的临时目录清扫与 `windowStateTimer` 释放）。
8. **ARC-02/ARC-10**：JSON 读写区分 ENOENT 与损坏（损坏→隔离 `*.corrupt-<ts>`+日志+只读降级，保留上一份好副本）；三套原子写收敛到 `json-store` 一份（补目录 fsync），registry 类操作加串行队列。
9. **ARC-05/ARC-06**：确立会话单一事实源（建议 SQLite，JSON 降为一次性迁移源后删除双写与 200 条截断）；任务切换与设置保存改为"校验→改内存→落盘→发布"，失败可回滚；数据目录切换改为"复制+校验+原子切换配置"事务。
10. **ARC-07**：给 `CopilotAgent` 真正的 `dispose()`（关 memory/analytics/runtime/插件临时目录），退出时 await；Memory 与 Proactive 分文件或合一连接；补 `dispose` 调用测试。
11. **ARC-04/ARC-08**：`shutdown()` 第一步停 scheduler 并置 `isQuitting` 拒绝新运行；停机超时不立即关库、等在途写入收敛或强制结束；send 入口取 generation 快照、每个 `await` 后复检，`stop()` 返回取消确认 Promise。
12. **SEC-04/SEC-05/SEC-06**：敏感路径名硬拒绝或单独确认 + 工具返回前脱敏；`bypassPermissions` 仅无限制 allow-all 时设置并补集成断言（或先向 SDK 验证语义后删该疑点）；本地 API 拒 URL 凭据、逐跳重校验 loopback、错误信息泛化。

### P2 — 结构拆分（2–3 周，可分步合并）

13. **拆 `index.ts`**：顶层加载抽 `bootstrap/`；86 个 IPC 按域拆文件共用 `assertTrustedSender` 中间件；调度器抽独立模块并注入时钟（终于可测到期判定与恢复）；为 bootstrap、任务激活、调度补集成测试（临时 userData 即可）。
14. **拆 `copilot.ts`**：会话管理 / CodeBuddyRunner / ToolRegistry（统一 trace 包装）/ MemoryContextService / AttachmentService；store 改构造注入。顺带消除两份系统提示词与四路 trace 包装的漂移（ARC-14）。
15. **拆 `agent-memory-store.ts`**：按表拆 Notes/Dream/Goals/Embeddings Repo，共享连接与 `withTransaction`，schema 独立并引入 `user_version`（为 ARC-11 的完整性检查与迁移留位）。
16. **UI-04/UI-05**：竞态规范统一（推广 `PureAgentRightPanel` 的请求序号范式；`SessionExplorer` 加 in-flight 守卫；乐观更新失败回滚）；`BrowserApi` 加版本字段或运行时握手；`Record<string,unknown>[]` 通道补运行时校验或强类型化；`CopilotEvent` 改判别联合。
17. **ENG-01**：为接线层补测试——把 `assertTrustedSender` 覆盖与 Provider 派发门抽到可测 helper 或直接增加 handler 级断言；两图表组件补消毒测试。`AGENTS.md` 的插件测试要求同步扩到接线层。

### P3 — 体验与卫生（择期）

18. **UI-02**：三窗口入口拆分 + `manualChunks`/懒加载（图表/图谱/设置窗按需）；双图表栈择一保留（新旧协议择一为默认，另一套仅历史会话懒加载）。
19. **UI-03**：v0 的 chart sanitize 与 v1 对齐（共用一份 validator）；`JSON.parse` 前加 payload 字节上限；`as never` 收敛为类型安全的 catalog 接口。
20. **ENG-03/CI-02/CI-03**：`test` 脚本串起 layout+集成（或文档明确说明）；benchmark 加断言比较（或改名为 smoke）；CI 与本地 `package:*` 共用同一命令路径；补 `workflow_dispatch`；actions 考虑 SHA 锁定；Node 版本对齐 `engines`。
21. **DOC-01/DOC-02/DOC-03/DOC-04、DEP-02/DEP-03、SEC-07~14、ARC-09/11/12/13、UI-06/07/08**：统一打包口径（三选一：补 ARM64/NSIS 构建路径，或改 README 宣称）；修正 CodeBuddy 口径与 `--plugin-dir` 描述；移除入库的 `.workbuddy*` 文件并补 `.gitignore`；补齐 `.env.example`；trace 批量落盘与保留策略；`quick_check` 定期完整性检查；日志 URL 脱敏；文档解析移入 UtilityProcess 并加解压上限；a11y 补齐（splitter 键盘、aria、`<html lang="zh-CN">`）。

---

## 5. 结论

| 维度 | 评价 |
|---|---|
| 安全性 | 基线高、无无条件可利用漏洞；短板在打包版环境变量信任、本地 API 无鉴权、Expert 权限等价错位三处条件性问题 |
| 可靠性/数据安全 | **最弱的一环**：启动顺序、损坏静默覆盖、双写撕裂、退出竞态——都是"平时无感、发作即丢数据"的组合性问题，需 P0/P1 优先收口 |
| 可维护性 | 叶子模块健康、编排层巨型化；拆 `index.ts`/`copilot.ts`/memory store 后可测试性可同步恢复 |
| 工程化 | 测试 helper 质量高但接线层缺席；无 lint/覆盖率；CI 屏蔽审计；依赖漏洞 24 个需入 CI 门 |
| 文档一致性 | 打包与 Provider 两处口径与代码/CI 不符，属"照文档操作会扑空"级错误，需尽快对齐 |

**建议的投入顺序一句话**：先用 1–2 天做完 P0 六项（环境变量门控、ErrorBoundary、拒绝即退出、本地 API token、`execute_code`、audit 门），再用一周收口数据安全（损坏隔离、单一事实源、dispose、退出竞态），然后才按步数拆巨型文件——三步做完，本仓的主要风险即可压到与其实现质量相称的水平，不需要推翻任何现有 store/插件设计。

---

*附：本报告所有行号均基于 2026-12-17 工作树；SEC-05（CodeBuddy bypass 语义）标记为待验证，未做 SDK 运行时实验；UI-02 的 5.4 MiB 为本次 build 产物实测（子审计测得约 5.67 MB，gzip 约 1.67 MB，同一数量级）。*

---

## 附录：ARC 高危项修复记录（2026-12-17 第二轮）

本轮修复 §2 登记表中 8 项架构高危问题（ARC-01~ARC-08），均为最小侵入式修改，`package.json`/`package-lock.json` 的既有未提交改动未触碰。验证：`npm run typecheck` ✅、Vitest **44 文件 / 313 用例全过**（新增 8 例）、`npm run build` ✅、layout 19/19 ✅、`test:utility-process-runtime` 与 `test:schedule-browser-session` 两个 Electron 集成 ✅。

| ID | 修复内容 | 关键位置 |
|---|---|---|
| ARC-01 启动顺序 | 崩溃处理、单实例锁、`second-instance` 注册、`app.setAppUserModelId` 全部提前到模块顶部（状态加载之前）；重复实例在接触任何 userData 前 `app.exit(0)`；启动期迁移/种子写改为 best-effort（`persistStartupJson`，失败只记日志不中断启动）；Memory 数据库打开失败降级为进程内存储 | `index.ts:54-85`（现行号以提交时为准）、`copilot.ts` `createMemoryStore()` |
| ARC-02 JSON 损坏 | 新增 `readJsonStateFile()` 区分 missing/ok/corrupt，损坏文件先隔离为 `<file>.corrupt-<ts>` 再用默认值，永不覆盖唯一副本；设置/工作区文档/项目/trace 数据目录/窗口状态/旧会话 JSON 全部接入；非法形状的工作区文档同样先隔离；`writeJsonAtomic` 补目录 fsync | `json-store.ts`、`index.ts` 各加载点 |
| ARC-03 拒绝不退出 | `unhandledRejection` 改为只记崩溃日志+操作日志（5s 窗口按错误名+消息去重）、不弹窗不退出，仅 `uncaughtException` 保持致命；调度 tick/启动运行/`whenReady` 链/`primeLoginShellEnvironment` 全部补 `.catch` 记录 | `diagnostics.ts`、`index.ts` tick 与启动段 |
| ARC-04 退出竞态 | `shutdown()` 第一步停 scheduler 并置 `isQuitting`（确认框等待期间亦然），取消退出时恢复调度；`processDueAgentSchedules`/Dreaming 入口与循环内检查 `isQuitting`；停 Agent 后有界等待调度收尾落盘（3s），再有界 dispose（5s）后才关库；`before-quit` 的浮动 `shutdown()` 补 catch | `index.ts` `shutdown()`、`start/stopSchedulerTimer` |
| ARC-05 状态撕裂 | `activateAgentTask` 改为"校验→改 Copilot→落盘→提交全局状态"，中途失败自动回滚 Copilot 上下文与两个状态文件；`agent:save-settings` 改为先落盘、再 `configure()`，失败回滚文件到旧设置，内存值取 `configure()` 规范化后的 `getSettings()` | `index.ts` `activateAgentTask`、`agent:save-settings` handler |
| ARC-06 会话双写 | SQLite 成为唯一事实源：`saveAgentSession` 只写 SQLite（+任务索引，索引写失败只记录不误报失败），删除 200 条截断 JSON 镜像；调度收尾改走 `saveAgentSession` 且会话保存/运行记录/调度定义三段落盘各自隔离失败（一段失败不跳过其余，run 不再卡 `running`）；JSON 仅作只读历史回退；`agent-data:select-directory` 改事务化：关库→复制数据库到新目录（目标已有不覆盖）→持久化配置→重开，任一步失败恢复旧目录+旧配置（`AgentTraceStore.setDirectory` 同步修复关库后同路径重开） | `index.ts` `saveAgentSession`/调度 finally/`agent-data:select-directory`、`agent-trace-store.ts` |
| ARC-07 关库与文件拆分 | 新增 `CopilotDesktopAgent.dispose()`（停会话→关 DuckDB→关 Memory，幂等），`shutdown()` 中有界调用，`will-quit` 同步兜底关闭；Memory/Proactive 的 `close()` 改幂等；Proactive 迁至独立文件 `agent-proactive.sqlite`，启动时一次性复制旧共享文件（含 WAL 边文件）再打开，Memory 继续用 `agent-memory.sqlite` | `copilot.ts`、`index.ts` `createProactiveStore()`、两 store 的 `close()` |
| ARC-08 Copilot 竞态 | `send()` 跟踪 `activeRequest` 并在每个 `await` 后复检 generation；`sendCopilot` 在记忆上下文解析后、系统提示构建后双重检查 generation 与 session identity，杜绝向已停会话发送；CodeBuddy 在记忆解析后与每步 query 前检查 abort 信号；`stopCopilotSession` 串行化防并发重复停机；`stop()` 取消后有界等待在途请求真正收敛（5s）再返回 | `copilot.ts` `send/sendCopilot/sendCodeBuddy/stop` |

未在本轮处理（仍按 §2 登记表跟进）：SEC-01~SEC-14 全部安全项（含 SEC-05 CodeBuddy `bypassPermissions` 待验证语义）、UI/ENG/DEP/DOC/CI 项、以及 ARC-09~ARC-14。ARC-01 的完整 `bootstrap()` 延迟加载未做——当前为"锁+崩溃处理前置、重复实例零接触退出、启动写不中断启动"的等价收口，模块顶层状态加载仍在锁后同步执行（锁持有者为唯一实例，无竞态）；如后续拆分 `index.ts`（路线图 P2-13），建议一并迁入 `bootstrap()`。

## 附录：渲染层（UI）修复记录（2026-12-17）

§2.3 的 UI-01~UI-08 已全部落地。验证：`npm run typecheck` ✅（同时修掉基线遗留的 MemoryManager 接口签名错误）、Vitest **45 文件 / 320 用例全过**（新增 7 例）、`npm run build` ✅、layout 19/19 ✅、两个 Electron 集成 ✅。

| ID | 修复内容 | 关键位置 |
|---|---|---|
| UI-01 | 根窗口、A2UI v0/v1 卡片、各图表实现均接入 `ErrorBoundary`；`sanitizeEChartsOption` 失败返回错误态并在 JSON 序列化前先拒绝函数值（避免 `JSON.stringify` 丢掉回调后误放行） | `main.tsx`、`AgentA2UICard.tsx`、`A2UIV1Canvas.tsx`、`finance-renderer-catalog.tsx`、`chart-option-sanitize.ts` |
| UI-02 | 三个窗口入口按查询参数懒加载；A2UI 画布、G6/X6、ECharts、Ant Charts 按需加载；`manualChunks` 拆出 `antd`/`react`/`a2ui`/`graphs`/`charts-echarts`/`charts-ant` | `main.tsx`、`AgentPanel.tsx`、`PureAgentRightPanel.tsx`、`FinanceChart.tsx`、`vite.config.ts` |
| UI-03 | v0 卡片改走共享命令校验器 + 预解析字节上限；v1 消息增加 1 MB/条上限；`as never` 改为 `BoxProps` 类型化组件表；catalog 注册移出渲染路径 | `AgentA2UICard.tsx`、`A2UIV1Canvas.tsx` |
| UI-04 | App/AgentPanel 初始快照与事件回调全部加卸载守卫；SessionExplorer 列表与详情各自加 in-flight 去重并合并手动刷新逻辑；ProactiveInbox 保存失败回滚并忽略过期响应；ExpertManager 用 dirty 标记保护未保存编辑 | `App.tsx`、`AgentPanel.tsx`、`SessionExplorer.tsx`、`ProactiveInbox.tsx`、`ExpertManager.tsx` |
| UI-05 | trace IPC 接入运行时解析器；`BROWSER_API_VERSION` 握手不匹配时显示错误而非静默降级；`CopilotEvent` 判别联合 + `switch` 收窄；A2UI 回传消息使用共享类型 | `main.tsx`、`SessionExplorer.tsx`、`AgentPanel.tsx`、`shared/agent-trace.ts` |
| UI-06 | ref 写入移入 effect；A2UI processor 改用 state 替换而非 `generation↔useMemo` 循环；消息列表不再依赖非稳定的 `send`；`useMemo` 依赖改为具体字段 | `A2UIV1Canvas.tsx`、`KnowledgeGraph.tsx`、`AgentPanel.tsx`、`FinanceChart.tsx`、`PureAgentRightPanel.tsx` |
| UI-07 | Markdown 链接渲染期校验 href；外部链接与远程图片分别复用 `isSafeExternalUrl`/`safeRemoteImageUrl`；favicon 使用白名单校验 | `MarkdownLink.tsx`、`MemoryManager.tsx`、`ContextDebugger.tsx`、`App.tsx` |
| UI-08 | `<html lang="zh-CN">`；主/Pure 分栏补键盘操作与 `aria-valuemin/max/now`；标签关闭拆成独立按钮并补 aria；图标按钮补标签；图表补文本替代 | `index.html`、`App.tsx`、`PureAgentWorkspace.tsx`、`PureAgentRightPanel.tsx`、`FinanceChart.tsx` |

构建产物：入口 `index` 3.1 kB、App 95 kB、三个窗口/图表/画布均为独立 chunk；`antd` 主 chunk 2.97 MB（gzip 903 kB）仍是最大单块，继续拆分需引入按需 Ant Design 组件导入，代价是改动面较大。SEC/ENG/DEP/DOC/CI 与 ARC-09~ARC-14 仍按 §2 登记表跟进。
