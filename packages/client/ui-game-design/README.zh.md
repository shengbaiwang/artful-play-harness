# @deepseek-ai/dsh-client-ui-game-design

[English](README.md) | 中文

纯浏览器游戏预览与试玩反馈界面。该包在 `Chat` 和 `Trajectory` 旁边贡献一个按需启用的 `Game` 条目。它向另行组合的引擎 Host 适配器请求构建和证据保存；Godot 实现为 [`@deepseek-ai/dsh-game-preview-godot`](../../game/game-preview-godot/README.zh.md)。

打开 Game 会请求一次 Web 构建，并在 iframe 中嵌入其不可变 URL。工具栏会显示 Host 绑定的项目名，在悬停时显示其绝对路径，并区分已配置的随附示例。重新构建当前项目会保持当前 generation 可试玩，直到替代构建成功并加载。Host 失败时保留当前预览，并显示有界诊断。

iframe 使用 `sandbox="allow-scripts allow-pointer-lock"`，不具有同源、表单、弹窗、下载或存储权限。它因此以不透明来源运行，无法借用 Harness 权限调用同源构建、试玩或采集 endpoint。

## 预览遥测

完成埋点的游戏可向父 window 发送版本 1 `dsh-game-preview` 消息。每条状态、日志或性能消息携带一个共享的非负 sequence。状态包含有界 JSON 和可选 tick 及状态哈希；日志使用 `debug`、`info`、`warn` 或 `error`；性能包含有限非负 FPS、帧时间和可选内存字节。

Client 只在 `MessageEvent.source` 是已挂载 iframe，且每个字段都通过校验时接受消息。它刻意不信任 `origin`，因为合法的 sandbox 游戏同样具有不透明来源。状态 JSON 最多八层、2,000 个值、每字符串 4,096 字符，且 UTF-8 编码后不超过 32 KiB。面板保留最新状态和性能样本及最多 50 条日志，并在替代构建成功后清空。

## 显式保存试玩

当前 iframe 加载后，玩家选择 `pass`、`mixed` 或 `fail`，可输入备注，然后显式保存该次试玩。请求包含当前 generation URL、试玩时间、判断和最新已接受遥测摘要。Client 不会自动上传消息。重新构建会使待完成的保存结果失效，并为新 generation 重置判断、备注与遥测。

面板显示 Host 返回的项目相对不可变证据路径。一次保存只记录该玩家的本次观测，不会将游戏或里程碑标记为已验收。

## 显式视觉证据

截图与录像控件调用 `getDisplayMedia`，因此每次采集都从浏览器的标签页、窗口或屏幕选择器开始。UI 会警告玩家所选表面可能包含敏感信息。Region Capture 可用时，可把已选标签页裁剪到 Game 舞台；无法裁剪的浏览器保留玩家准确授权的表面，而不会读取不透明 iframe。

截图编码一帧 PNG。录像使用首个受支持的 WebM 编码器，并在玩家按键、浏览器停止共享、字节上限或时长上限到达时结束。Client 在上传前执行成功构建公布的限制，视图销毁时取消活跃采集，并忽略重建或卸载后的过期授权、编码和保存完成结果。Host 响应给出不可变媒体与 sidecar 路径。

`/client` 入口只导出 `apply` 和 `inject`。Endpoint 解析、wire 值与 UI 状态保留为包内实现。

## 模型体验

无，因为 Client 不添加提示区段、工具 schema 或 Session event；已持久化项目记录的模型可见读取由另一个已记录工具负责。

#### KV Cache 影响

无；Client 不改变模型上下文。

## 已知限制与暂缓工作

- 预览遥测可选；没有埋点时玩家仍可保存判断。
- 采集只保留视觉帧，不保留输入历史，也不录制音频。
- Region Capture 与 WebM codec 可用性因浏览器而异。
- iframe 加载不证明引擎启动或玩法成功。
- 生成构建与持久化策略属于组合的 Host 适配器。
