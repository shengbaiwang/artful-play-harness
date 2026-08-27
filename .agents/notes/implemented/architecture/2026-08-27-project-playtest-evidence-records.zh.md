# Agent Note: 项目试玩证据记录

Status: implemented

[English](2026-08-27-project-playtest-evidence-records.md) | 中文

## 问题

不透明浏览器遥测让运行中的游戏在 Game 面板可观测，但短暂样本无法为后续 Agent 轮次提供信息，不能跨越重新构建，也不能支持用户编写的报告。持久化每条已发送样本会把高频、可选埋点变成无界项目或 Session 数据。如果不通过已记录读取就把浏览器消息当作模型输入，还会违反“模型可见即已记录”要求。解决方案必须可跨游戏类型和引擎复用，同时防止 sandbox 游戏借用 Harness 权限写入。

## 决定

引擎无关 `@deepseek-ai/dsh-playtest-evidence` 库拥有版本 1 记录，其中包含一个显式 `pass`、`fail` 或 `mixed` 玩家判断、可选备注、试玩时段、预览 URL，以及最新已接受状态、性能与有序日志的有界摘要。它校验并复制不可信浏览器 draft。可信 Host 在持久化前添加 UUID、创建时间、适配器 id 与适配器自有 generation。该格式记录一次观测，不携带 Harness 计算的验收结论。

浏览器 Client 绝不自动上传遥测。玩家从已加载 Game 视图保存，该视图只中继当前已校验摘要。Godot Host 适配器要求同源 JSON 请求，限制完整请求体，验证不可变预览 generation 仍然活跃，串行化并发写入，并在规范项目根内存储不可变记录和原子替换的 `evidence/playtests/latest.json`。项目相对配置目录在加载时会因字面路径逃出被拒绝，在保存时会因规范化发现符号链接逃出而被拒绝。

Host 适配器与浏览器 Client 是不同包与编译面。`client/ui-game-design` 保持普通纯浏览器 Client 包；`game/game-preview-godot` 拥有 Node 文件系统、子进程与 HTTP 行为。可移植证据库不属于任一编译面，可由其他引擎适配器与模型 consumer 共享。

`game_playtest_read` 通过 `ctx.fs` 读取选定持久记录，再次校验，并返回紧凑有界结果。模型提示要求在依据已保存浏览器反馈或遥测行动前进行该读取。工具调用与结果使用普通 Agent loop，因此可从 Session 日志重建模型看到的准确证据，而不必把项目记录本身变成 Session event。

## 考虑过的替代方案

**将每个遥测样本追加到 Session 日志。** 拒绝，因为性能与玩法消息可能高频、可选且涉及隐私。刻意用户保存提供有界语义检查点，而不是录制流。

**让 sandbox iframe 直接向证据 endpoint 发送。** 拒绝，因为不透明 iframe 刻意不具备 Harness 同源权限。Client 必须验证已挂载 `WindowProxy`、校验字段并中继用户确认的摘要。

**只将试玩证据存为 Session event。** 拒绝，因为证据属于游戏项目，必须跨 Session 与工具可用，且可能由一次对话之外的项目自动化消费。模型可见读取结果会被记录。

**把持久化与浏览器 UI 放入一个包。** 拒绝，因为普通 Client 包使用一个浏览器编译面，不能拥有 Node Host 代码。分离的引擎 Host 与通用 Client 包也使引擎替换保持明确。

**将已保存 `pass` 当作发布验收。** 拒绝，因为玩家判断只覆盖一次预览会话。设计校验、确定性或非受管模拟证据、引擎诊断、视觉评审与项目专属门槛仍相互独立。

## 结果

- 玩家可为已试玩预览 generation 保存可执行反馈，并携带准确的已接受状态、日志尾部与性能样本。
- 证据随游戏项目持久化，而模型访问保持有界、已校验且已记录。
- 其他引擎可使用其自有 Host 适配器与 generation 语义复用记录格式和 Game Client 协议。
- 替换 `latest.json` 失败时，不可变记录可能仍然保留；Host 报告 `SAVE_FAILED`，项目自动化可检查或协调该目录。
- 完整回放、视频、截图、记录聚合与失败 QA 自动修正仍是独立 capability。已校验设计的 Team 启动在[游戏开发 Team 启动](2026-08-27-game-development-team-bootstrap.zh.md)中单独实现。
