# Godot 游戏开发平台

[English](README.md) | 中文

> [!WARNING]
> 这项仅供源码使用的技术预览不属于已发布 DSH profile。它的包接口、配置和项目证据格式可能在稳定版本发布前变化。

本示例把可复用的 AI 游戏开发平台与平台操作的 Godot 项目分开。平台可以并发服务多个游戏，但每个活跃游戏都在独立的 DSH 进程和 Godot 编辑器中运行。各进程复用同一份平台 overlay，不共享项目文件、MCP 连接或实时会话状态。

每次项目运行仍包含五个相互独立的证据提供方：

1. `game-design.json` 记录玩家意图、引用关系、预算和验收检查。
2. `game_design_validate` 拒绝不完整或内部不一致的设计记录。
3. Godot 运行游戏及其确定性试玩测试。
4. Game 面板将显式玩家判断与当前有界浏览器遥测一起保存，并采集用户授权的 PNG 或 WebM 证据。
5. 有日志的证据读取器先验证已保存记录与媒体，再由固定 DeepSeek 视觉 subagent 按具名视觉检查评审截图。

## 平台层与项目层的归属

平台层负责可复用行为；游戏仓库负责所有游戏专属状态。

| 层级 | 负责内容 | 不得包含 |
|---|---|---|
| 平台 | [`cordis.yml`](cordis.yml)、带版本设计校验器、持久游戏团队启动器、反馈路由器与证据读取器、Game Client、Godot 预览 Host 适配器、Kimi 主 Agent 配置、DeepSeek 视觉评审、Godot MCP 传输默认值和跨项目测试 | 游戏名称、场景、脚本、资产、平衡数值、截图证据或固定项目路径 |
| 游戏项目 | `game-design.json`、`project.godot`、场景、脚本、资产、试玩测试、`.mcp.json` 和保存的验收证据 | 共享 Agent、校验器或 MCP 组合的副本 |

游戏项目根目录就是运行时身份。DSH 从该目录启动，`game_design_validate` 在该目录解析路径，Godot MCP 子进程以该目录作为工作目录和 `GODOT_MCP_PROJECT_PATH`，持久化会话也记录该目录。随附的 [`prototype`](prototype) 只是一个示例项目，不是平台要求的目录。

项目可以采用以下最小布局，并在另一个仓库中独立演进：

```text
game-alpha/
  game-design.json
  project.godot
  scenes/
  scripts/
  assets/
  tests/
  evidence/
```

## 自动启动 Agent Team

如果起点是原始创意，已获授权的 Team Lead 先调用 `game_idea_start`。该工具创建或恢复一个由设计师所有的 intake 任务；设计师必须编写 `game-design.json`、通过 `game_design_validate`、完成任务并通知 Lead。Lead 随后可调用 `game_team_start`，它复用设计师，并创建或恢复玩法工程师、美术总监、QA 试玩员、发布集成者和五个共享任务，其依赖图如下：

```text
design and acceptance
  +-> simulation and gameplay implementation --+
  +-> art and presentation integration --------+-> automated and browser playtest
                                                     +-> feedback correction and delivery
```

设计任务会立即分配。后续任务在依赖完成前保持 blocked；每个队友读取共享任务状态，只在 ready 后领取工作。重复调用会复用匹配的角色名与任务 subject，重建缺失后缀，并唤醒未完成的非活跃角色。如果保留角色名发生职责冲突或已持久失败，工具会在创建新任务前停止。Team 成员共享项目 checkout 与常规 Harness 文件系统、权限、构建、版本和评审策略；任务 write scope 是协作提示，不是安全锁。

## Harness 前端

该 overlay 在标准 `Chat` 和 `Trajectory` tab 旁添加一个按需启用的 `Game` tab。首次进入时，Harness 会对当前项目执行 headless Web 导出，发布生成的 `.html`、`.wasm`、`.pck`、JavaScript 与资产，再把这份真实构建加载到不透明来源 iframe 中。工具栏会显示 Host 绑定的项目名，在悬停时显示其绝对路径，并明确标记随附示例。**重新构建当前项目**会重复导出，并只在新 generation 成功后刷新 iframe，因此已有游戏在编译期间或替代构建失败后仍可继续试玩。

示例的 `main.gd` 还通过 `JavaScriptBridge` 发送 Client 定义的带版本预览遥测协议：带简单状态哈希的状态快照、玩法日志，以及周期性 FPS/帧耗时样本会显示在 iframe 下方。该埋点属于游戏项目代码；其他引擎或游戏可发送相同通用消息，无须采用 Pulse Forge 状态或严格的确定性 tick。Client 会校验并限制每条消息，并在替代构建成功后清空它们。

试玩后选择结果、添加可选反馈，再选择 **保存本次试玩**。Host 在游戏项目中写入不可变记录，并更新 `evidence/playtests/latest.json`。Chat 仍是自然语言开发入口，可调用文件系统、Godot MCP、`game_idea_start`、设计校验器、`game_team_start`、`game_playtest_read` 和视觉评审工具。要求 Agent 在修复观测到的行为前读取最新记录。保存的浏览器观测是一次会话的证据，不表示验收；接受改动前仍须重新运行独立的确定性检查与视觉检查。

选择 **截图** 或 **开始录像** 会打开浏览器显示表面选择器。所选标签页、窗口或屏幕可能包含敏感信息；Region Capture 可把受支持的已选标签页收窄到 Game 舞台。Host 在 `evidence/captures` 下持久化不可变 PNG 或 WebM 媒体及 sidecar，`game_capture_read` 会先验证媒体对，再把截图路径交给 `read_image` 或视觉评审。

`game_playtest_read` 报告 `fail` 或 `mixed` 后，Lead 调用 `game_feedback_route`。证据 ID 会创建一个去重玩法修正和一个依赖该修正的 QA 复测。玩法工程师立即被唤醒；修正完成后重复路由会分配并唤醒 QA。发布集成继续前，复测必须保存新试玩与所需采集证据。

设计、玩法、美术与 QA 任务完成后，Lead 或发布集成者使用已构建文件、当前证据、回滚 ref 和指令调用 `game_release_prepare`。工具写入不可变 `game-release-<version>.json` 清单，其中含文件 version 与 size。相同重试恢复同一记录；已变更输入不能覆盖该版本。

## 前置条件

- Godot 4.2 或更高版本，并已安装匹配版本的导出模板。
- `export_presets.cfg` 中存在名为 `Web` 的 Web preset。随附 prototype 提供适合 Harness iframe 的单线程 preset。
- Node.js 22 或更高版本，以及已完成 `pnpm install` 的 DeepSeek Harness 源码检出目录。
- 通过 DSH 常规凭据来源提供 `MOONSHOT_API_KEY` 和 `DEEPSEEK_API_KEY`。
- 从 Godot AssetLib 或 GitHub release 安装 Godot MCP Toolkit 1.0.0，并在每个游戏项目的**项目设置 → 插件**中启用。
- 一次性安装固定版本桥接程序：`npm install -g @npgamedev/godot-mcp-server@1.0.0`。

Toolkit 和 bridge 是 MIT 许可的独立社区项目，不是 Godot 官方组件。编辑器插件负责 Godot 侧 WebSocket 访问，npm bridge 通过 stdio MCP 暴露工具。DSH 只加载通用 MCP 客户端，不内置这两个组件。

主 Agent 使用已安装 pi-ai 的 `moonshotai` 目录，并默认选择其中准确的 `kimi-k3` 条目。只有当所选 Moonshot 兼容部署使用另一个目录 id 时，才设置 `DSH_KIMI_MODEL`。

## macOS 一键启动器

双击 [`start.command`](start.command)，或在仓库根目录运行 `open examples/godot-game-design/start.command`。未设置 `DSH_GAME_PROJECT` 时，启动器会打开 macOS 原生对话框，可继续上次项目、选择其他文件夹或打开随附示例。它会在启动前校验 `project.godot` 和具名 `Web` 导出 preset，将已接受路径记录为 `$DSH_HOME/game-launcher/last-project`（默认位于 `~/.dsh` 下），自动安装缺失的 workspace 依赖、构建缺失的 Web dist、从 `3080` 起选择第一个空闲端口启动 Harness，并在 Web 组合就绪后打开浏览器。Terminal 窗口持有服务器；在该窗口按 Control-C 即可停止。

设置 `DSH_GAME_PROJECT` 可以用 Godot 项目的绝对路径跳过选择器；已接受的显式路径也会成为最近项目。设置 `DSH_WEB_PORT` 可选择首先尝试的端口。Godot 无法以 `godot` 命令使用时可设置 `DSH_GODOT_COMMAND`；在 macOS 上，示例默认改用 `/Applications/Godot.app/Contents/MacOS/Godot`。只有需要禁止打开浏览器时才设置 `DSH_NO_OPEN=1`：

```sh
DSH_GAME_PROJECT="/absolute/path/to/game-alpha" DSH_WEB_PORT=3081 ./examples/godot-game-design/start.command
```

## 运行一个项目

先安装一次 DSH 源码检出目录的依赖，在 Godot 中打开游戏项目，再从同一项目根目录启动源码 CLI。必须使用绝对路径，因为改变进程工作目录正是建立项目隔离的操作，而且实验性校验器不属于已发布 CLI 的依赖集合：

```sh
export DSH_REPO="/absolute/path/to/deepseek-harness"
export DSH_PLATFORM_PATCH="$DSH_REPO/examples/godot-game-design/cordis.yml"
export TSX_TSCONFIG_PATH="$DSH_REPO/tsconfig.json"
cd "/absolute/path/to/game-alpha"
node --import "$DSH_REPO/node_modules/tsx/dist/esm/index.mjs" "$DSH_REPO/apps/cli/src/bin.ts" web --patch "$DSH_PLATFORM_PATCH" --port 3080 --no-open
```

若使用随附示例，请把最后的 `cd` 路径设为 `$DSH_REPO/examples/godot-game-design/prototype`。不要设置另一个项目路径变量：进程工作目录就是刻意设置的唯一项目根目录。

MCP 服务以 `GODOT_MCP_READ_ONLY=1` 启动，会隐藏修改引擎的工具。这是学习阶段：让 Agent 发现 Godot 工具、检查已打开场景、运行项目、收集诊断、执行试玩，并采集具名截图。

完成一次完整只读闭环后，再为一个有人监督的项目进程开启编辑器修改：

```sh
export DSH_GODOT_MCP_READ_ONLY=0
node --import "$DSH_REPO/node_modules/tsx/dist/esm/index.mjs" "$DSH_REPO/apps/cli/src/bin.ts" web --patch "$DSH_PLATFORM_PATCH" --port 3080 --no-open
```

MCP 修改后检查项目 diff，并重跑全部检查。这个开关只控制社区 MCP 服务；DSH 文件系统和审批策略仍独立生效。

## 并发运行多个项目

每个活跃游戏启动一个单元。一个单元包含一个项目根目录、一个 Godot 编辑器、一个 DSH 进程，以及各自独立的 Web、编辑器、运行时和 GDScript LSP 端口。各进程可以共享常规 DSH 主目录：会话持久化仍按项目工作目录分开记录。

| 进程单元 | 项目根目录 | DSH Web | 编辑器 MCP | 运行时 MCP | GDScript LSP |
|---|---|---:|---:|---:|---:|
| Alpha | `/games/game-alpha` | 3080 | 6550 | 6560 | 6005 |
| Beta | `/games/game-beta` | 3081 | 6551 | 6561 | 6006 |

对每个单元，在启动对应 Godot 编辑器和 DSH 进程之前导出该单元的三个 `GODOT_MCP_*_PORT` 值。以匹配的 `--lsp-port` 启动 Godot，再使用该单元的 Web 端口和项目根目录运行前面的 DSH 命令。Toolkit 的项目注册表可以发现编辑器和运行时端口，但显式使用唯一值能让并发设置与诊断保持明确。

不要在已有 DSH Host 中打开第二个游戏项目并期待 MCP 工具自动改为指向新项目。MCP 连接生命周期和工具发现属于已加载的插件实例，因此不同项目需要不同进程单元。第二个源码检出目录或仓库就足够；平台 overlay 保持不变。

## 建议的首个任务

```text
Read game-design.json and run game_design_validate. Read the latest browser record with game_playtest_read and the latest capture sidecar with game_capture_read when they exist. Route fail or mixed feedback with game_feedback_route after the Team is started. Use the Godot MCP tools to inspect and run the open project without changing it. Execute every deterministic scenario named by the design, inspect each required screenshot with read_image, then call review_game_visuals with the matching expected result. Report a pass/fail table and do not call the game accepted unless every required check has external evidence.
```

## 验收标准

| 门槛 | 通过条件 | 证据所有者 |
|---|---|---|
| 设计 | `game_design_validate.valid` 为 true 且错误数为零 | DSH 校验器 |
| 脚本 | Godot 解析项目且无脚本错误 | Godot 编辑器/MCP 诊断 |
| 行为 | 每项确定性试玩测试均成功退出并打印其预期标记 | Godot 进程 |
| 运行时 | 每个具名状态转换和拒绝场景均与设计一致 | MCP 驱动试玩 |
| 浏览器 | 保存的玩家结果、状态、日志和性能与已试玩预览 generation 一致 | Game 面板与 `game_playtest_read` |
| 视觉 | 每个指定截图媒体对通过校验、完成检查、无裁切，并展示其必需状态与控件 | `game_capture_read`、`read_image` 与 DeepSeek 视觉评审 |
| 范围 | 里程碑工作不超过设计声明的预算 | 人类负责人 |

当 `PATH` 中存在 Godot 可执行文件时，可直接运行示例的确定性行为检查：

```sh
godot --headless --path "$DSH_REPO/examples/godot-game-design/prototype" --script res://tests/playtest.gd
```

文档有效只是必要条件，不是充分条件。候选版本必须通过全部七项门槛；模型陈述如果没有上述外部证据，就不算通过。

## 学好插件的方法

按能力阶梯推进：

1. **发现：**检查 `discover_tools`、工具分组、工具说明和编辑器连接状态。
2. **观察：**在只读模式查询场景树、脚本、诊断、运行时状态和截图。
3. **复现：**重复同一试玩两次，对比计数、诊断和截图路径。
4. **修改：**只为一个小型场景或脚本改动开启写入，并预先写出预期结果。
5. **恢复：**主动制造一个可逆错误，确认诊断能发现它，再恢复并重跑检查。

只有理解某组工具的调用参数、编辑器可见效果、失败消息和恢复路径后，才提升该组权限。维护简短的成功调用与常见失败手册；不要把 MCP 服务的完整 schema 复制进提示词，因为 DSH 已从服务端发现它。

## 已知限制

- 一个 DSH Host 不能在项目之间动态重定向其已加载的 Godot MCP 连接；并行项目需要独立进程单元。
- 校验器仍是实验性私有包，因此该 overlay 需要从源码检出目录启动，不能只使用已发布 CLI。
- 并发 Godot 编辑器需要不同的 Web、编辑器、运行时和 GDScript LSP 端口。
- 仓库不内置 Godot 可执行文件、导出模板或编辑器插件。Game 会在预览面板中报告可执行文件、模板、导出和产物校验失败。
- 随附 Web preset 为单线程，因为多线程 Godot 导出要求顶层 Harness 页面具备跨来源隔离。
- `deepseek-v4-flash-vision-exp` 和 K3 的可用性取决于所配置账户或网关。
- 示例界面使用内置控件和占位样式；正式美术、音频、输入重映射、平台专属打包/签名/分发、记录聚合、多方案设计评审、按子系统路由失败与相关失败聚类不属于本切片。
