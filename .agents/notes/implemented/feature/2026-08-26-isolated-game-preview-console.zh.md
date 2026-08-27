# Agent Note：隔离的 Godot Web 预览

Status: implemented

[English](2026-08-26-isolated-game-preview-console.md) | 中文

## 问题

[Godot 游戏开发组合](2026-08-26-godot-game-design-prototype.zh.md)为 Agent 提供项目工具与外部证据检查，但仅浏览器端的 canvas fixture 无法如实反馈当前 Godot 场景与脚本是否可玩。每次检查都打开编辑器也会让试玩脱离 Harness 开发对话。真实引擎导出必须无法读取 Harness 应用状态或借用 Harness endpoint 权限，浏览器请求也不得选择任意 Host 文件系统路径。

## 决策

采用职责独立的三层架构：Godot 项目保持为确定性游戏内核，`@deepseek-ai/dsh-game-preview-godot` 控制 Host Web 构建与静态发布，纯浏览器 `@deepseek-ai/dsh-client-ui-game-design` 包在 Chat 与 Trajectory 旁提供隔离的可玩 Game 视图。两个包都按需启用，不改变普通 Web profile 或模型请求。

Host 把一个插件实例绑定到 `process.cwd()`。打开 Game 会发送同源 `POST`，为这个固定项目根目录启动 headless Godot 导出。每份构建响应都会返回路径最后一段、Host 绝对路径与部署方拥有的随附示例标记；工具栏会呈现该项目标识，而浏览器仍不能选择或修改它。配置可选择 Godot 命令、具名 preset、debug 或 release 模式、示例标记、超时、终止宽限、捕获输出上限与保留 generation 数。subprocess capability 使用凭据净化的环境处理和进程树终止来解析并启动可执行文件。并发构建请求会加入活跃导出；插件卸载时先中止并等待它退出，再删除临时产物。

每次成功导出都会成为不可变的临时 generation。只有同时存在 `index.html`、一个 `.wasm` 文件和一个 `.pck` 文件才会发布，而且只有进程成功后发现的普通文件会进入路由表。至少保留两个 generation，让 iframe 在替代构建期间继续使用上一份产物。重新构建失败时，活跃预览保持不变并显示有界诊断。浏览器不能提交项目路径，构建 endpoint 会拒绝非 `POST` 与非同源请求。

Game 视图在首次挂载时自动构建，并以 `sandbox="allow-scripts allow-pointer-lock"` 且不含 `allow-same-origin` 的 iframe 加载返回的 generation URL。iframe 可以执行 Godot runtime，但不能读取 Harness DOM 或使用 Harness origin。重新构建会重复 Host 导出，并只在成功后替换 iframe。托管资源声明明确的 MIME type，其中包括 `application/wasm`，并使用 no-store 响应头。随附 preset 关闭 Web 线程支持，因为本切片不包含顶层跨来源隔离。独立的[不透明预览遥测决策](2026-08-27-opaque-game-preview-telemetry.zh.md)让 iframe 能上报有界状态、日志和性能，而不获取 Harness 权限。

浏览器 CI 在 subprocess seam 使用可执行 exporter fixture。它生成可交互 HTML 文档以及必需的 JavaScript、Wasm 与 pack 资源，通过组装后的应用证明自动构建、静态托管、不透明 iframe 加载、用户交互和 generation 替换。独立测试运行真实 Godot 确定性试玩，并覆盖失败、超时、请求合并、清理、符号链接和路由行为。该 fixture 永远不会替代 Godot 内核成为产品状态。

示例保留 macOS `start.command` 源码包装脚本。未设置 `DSH_GAME_PROJECT` 时，原生对话框可继续上次项目、选择其他目录或打开随附示例；已接受的项目根目录必须包含 `project.godot` 和具名 `Web` preset，并会成为 `$DSH_HOME/game-launcher/last-project` 符号链接。显式 `DSH_GAME_PROJECT` 会跳过对话框并更新同一条最近项目链接。该包装脚本通过 pnpm 安装缺失的 workspace 依赖、构建缺失的 Web dist、应用游戏开发 overlay、从请求值起选择第一个可用端口，并让 Terminal 进程保持为服务器所有者。`DSH_WEB_PORT` 与 `DSH_GODOT_COMMAND` 分别选择初始 Web 端口和可执行文件。该包装脚本不安装 PATH 条目，也不持有 checkout、升级或回滚状态，因此保持[源码运行决策](../simplification/2026-08-10-source-run-without-managed-installer.zh.md)。

## 考虑过的替代方案

**继续把确定性浏览器 canvas 作为 Game runtime。** 否决，因为它会重复引擎行为，并可能在真实 Godot 项目无法解析、导出或运行时仍表现正常。

**每次可玩检查都要求使用 Godot 编辑器。** 否决，因为这会阻断集成浏览器反馈闭环，也无法提供由 Harness 控制的重新构建状态与诊断。

**为 Godot 导出提供同源访问。** 否决，因为实验性游戏代码可能读取 Harness 应用状态并调用同源 endpoint。脚本与 pointer lock 已足以支撑可玩预览。

**让浏览器选择项目路径或导出命令。** 否决，因为浏览器输入不得扩大 Host 文件系统或 subprocess 权限。一个进程单元已经建立唯一权威游戏根目录与部署方控制的命令。

**用游戏专属应用替换 conversation 栏。** 否决，因为游戏开发仍需要 Chat、Session 导航、轨迹、审批与工具呈现。一个视图条目可与这些界面共同组合。

## 后果

- Game 显示当前 Godot Web 构建而非浏览器模拟器，重新构建具备真实的编译并刷新语义。
- 浏览器试玩、Harness 构建控制与确定性引擎行为可以独立演进，而不重复项目状态。
- 可执行文件、preset 或导出模板缺失、产物异常、超时与进程失败都会显示在 Game 视图中，同时先前发布的 generation 仍保持可玩。
- 预览 generation 是进程自有的临时产物，不是发布包、Session 证据，也不证明确定性检查与视觉验收已经通过。
- 在线程化 Web 导出所需的顶层跨来源隔离策略被明确采用前，该模式保持不受支持。
- 每个并发活跃游戏仍需要独立进程单元，因为工作目录、构建控制器、MCP 连接与 Session 状态共享该单元身份。
