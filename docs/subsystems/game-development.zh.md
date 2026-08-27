# 游戏开发反馈闭环

[English](game-development.md) | 中文

可复用游戏开发层将四类归属分开：

| 单元 | 可复用职责 | 每款游戏的职责 |
|---|---|---|
| `game-simulation` | 指令、可选固定 tick、种子随机数、检查点、回放、状态哈希、场景执行 | 状态、指令与事件 union，玩法转换、AI、关卡与胜负规则 |
| `playtest-evidence` | 带版本的玩家判断、有界遥测和浏览器采集 sidecar | 游戏状态快照中的埋点字段 |
| 引擎预览 Host | 构建生命周期、临时 generation 托管、项目试玩与媒体持久化 | 导出 preset、引擎项目、场景、资源与运行时呈现 |
| Game Client | 隔离的可玩 iframe、遥测、反馈和显式屏幕共享采集控件 | 浏览器输入转换与游戏观测发送 |
| `experimental/tool-game-team` | 原始创意设计师 intake、将已校验设计转为持久角色 DAG，并按证据路由修正/复测 | 项目专属设计决策、实现、资产、证据与交付 |
| `client/ui-game-team` | 与 provider 无关的角色 profile、工作流编辑、启动检查、版本历史与 Team 运行 projection | 所选模板、角色路由、预算、权限与项目设计路径 |

Godot 适配器是 `game-preview-godot`。它与纯浏览器 `client/ui-game-design` 组合；其他引擎可实现相同构建与证据 endpoint，或提供另一个 Client，而无须改动模拟或证据格式。

## 观测流

```text
game project -> Web export -> opaque iframe -> validated telemetry in browser memory
                                      |
                                      +-> explicit player judgment -> evidence/playtests/<record>.json
                                      |                                      |
                                      +-> browser-authorized PNG/WebM -> evidence/captures/<media + sidecar>
                                                                                  |
                                      logged game_playtest_read / game_capture_read tool results -> model
                                                                                  |
                                              fail or mixed -> correction task -> independent QA re-test
```

iframe 不能使用 Harness 同源权限。Client 是可信中继：它只接受当前已挂载 frame 的消息，进行校验与限制，并且只在玩家选择保存后发送一份摘要。截图与录像控件另行调用浏览器显示表面选择器，因此采集权限永远不来自 iframe。Host 在规范项目根内持久化前校验活跃 generation、元数据、媒体签名与配置限制。模型通过 `ctx.fs` 读取持久 sidecar；普通工具调用与结果使模型可见元数据可从 Session 日志重建，而截图像素要求已记录的 `read_image` 调用。

浏览器遥测、确定性回放、引擎诊断、截图和玩家判断回答不同问题。任一项都不能单独建立里程碑或发布验收。项目自动化组合该游戏设计与规则声明的必需检查。

## 进程单元

一个活跃游戏使用一个项目根进程单元：一个 DSH Host、一个工作目录、一个引擎/MCP 连接和一组临时预览 generation。多款游戏在独立进程中复用 overlay。这使相对文件系统访问、持久 Session、证据、端口和引擎生命周期对齐，无须引入可变全局项目选择器。

## 团队启动

`game_idea_start` 与 `game_team_start` 构成建立在现有 Agent Teams 服务之上的两阶段实验性 consumer。准确的 Team Lead 可先提供有界原始产品意图：intake 创建一个持久设计师任务，且只启动游戏策划，其验收要求完整版本 1 设计通过 `game_design_validate`。Lead 随后把该项相对设计路径交给 `game_team_start`；启动在完整 roster 变更前校验它，预检保留角色名冲突与持久失败，然后围绕已复用的设计师创建玩法工程师、美术总监、QA 试玩员与发布集成者及其依赖任务。稳定路径、角色名与任务 subject 让重复调用成为恢复操作，而不是第二支团队。

该启动器不替代 Agent Teams、项目权限、源码控制、构建策略、评审或回滚。它把这些现有设施组合为一个游戏开发起始图。出现已校验 `fail` 或 `mixed` 浏览器记录后，`game_feedback_route` 会扩展该图：按证据 ID 去重，分配玩法修正，让独立 QA 复测受该修正阻塞，在 ready 时唤醒各负责人，并通知发布集成冻结交付。通过记录不会创建修正工作。设计、玩法、美术和 QA 任务完成后，`game_release_prepare` 校验当前交付物与证据，并发布带文件 version 和显式回滚指令的不可变版本化 manifest；相同重试会恢复，内容漂移不能覆盖发布记录。

Team 会话视图无需 YAML 即可编辑同一份 Host 所有配置。每个派生角色都具有通用主/备路由、请求预算、权限预设、视觉要求和启用状态；工作流编辑器控制 blocker 与建议写入范围。启动检查会在允许 `/game-team-start` 前验证实时提供商凭据与声明能力、角色 DAG、权限预设及一次真实 Godot Web 导出。已保存模板保留有界不可变历史，运行状态栏则投影 Agent Teams 成员、任务、owner、ready 状态和备用激活。Lead Session 内的角色 profile 快照让预算、权限与自动备用模型在成员冷恢复后保持有效。

## 当前闭环

可运行 [`godot-game-design`](../../examples/godot-game-design/README.zh.md) 示例证明了无密钥原始创意设计师 intake、设计校验、可重试的持久五角色 Team 启动、有日志的试玩与采集读取、按证据路由修正、不可变发布 manifest 发布、真实 Godot 项目行为脚本，以及组装浏览器路径：导出 Web generation、试玩、接收状态/日志/性能消息、保存玩家反馈、经浏览器授权采集 PNG 或 WebM 并重新构建。自动选择默认玩法负责人之外的正确子系统、聚合相关记录、比较多份设计方案，以及平台专属打包、签名与分发仍属于后续工作流层。
