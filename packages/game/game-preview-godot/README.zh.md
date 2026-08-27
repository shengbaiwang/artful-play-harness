# Godot 预览 Host 适配器

[English](README.md) | 中文

`@deepseek-ai/dsh-game-preview-godot` 导出 Host 进程工作目录中的 Godot 项目，托管成功的 Web generation，并持久化由浏览器显式保存的试玩与采集证据。它是纯浏览器界面 [`dsh-client-ui-game-design`](../../client/ui-game-design/README.zh.md) 的引擎适配器；只加载其中一个包无法组成完整功能。

## 预览生命周期

`POST /game-preview/build` 启动或加入一次 Godot headless 导出。命令使用固定的进程工作目录、配置的 Web preset、debug 或 release 模式，以及 Host 自有的临时输出目录。每份构建响应都会用路径最后一段、Host 绝对路径和已配置的随附示例标记来识别该项目，使操作者能核对 Game 视图所控制的项目；浏览器不能修改这些值。导出成功后获得不可变的 `/game-preview/assets/<generation>/index.html` URL。至少保留两个 generation，使新版导出期间旧版仍可试玩。卸载时会中止并等待活跃导出，等待已排队的证据写入，然后删除生成的预览。

只托管导出成功后发现的普通文件。符号链接、未知 generation、错误 URL 编码、目录请求和路径穿越均不可见。资源响应使用明确的 MIME type 和 no-store 响应头。构建、试玩与采集 endpoint 只接受同源 `POST`；不透明来源的游戏 iframe 仍可读取生成资源。

## 试玩持久化

`POST /game-preview/evidence` 以 `application/json` 接受一个有界的版本 1 [`PlaytestEvidenceDraft`](../playtest-evidence/README.zh.md)。其引用的预览 generation 必须仍然活跃。Host 分配 UUID、创建时间、`godot-web` 适配器 id 和 generation，再串行化写入，防止并发保存以错误顺序替换 `latest.json`。

每次接受保存都写入不可变的 `<createdAt>-<id>.json`，并原子替换 `evidenceDirectory` 下的 `latest.json`；默认目录为 `evidence/playtests`。配置目录必须相对于项目，且不能包含空、当前或父级 segment；创建后还会转为规范路径，符号链接逃出项目根时保存失败。如果写入不可变记录后替换 `latest.json` 失败，该记录可能保留而 `latest.json` 不变；调用方收到 `SAVE_FAILED`，可在重试前检查目录。

## 浏览器采集持久化

`POST /game-preview/capture` 只有在 Client 获得显式浏览器屏幕共享授权后，才接受一份完整 PNG 截图或 WebM 录像。请求头携带活跃不可变预览 URL、媒体类型、尺寸和录像时长。Host 在分配身份并写入项目文件前，会校验元数据、活跃 generation、配置的字节与时长限制，以及 PNG 或 WebM 签名。

每次接受采集会在 `captureDirectory` 下写入不可变媒体和版本 1 JSON sidecar，并原子替换 `latest.json`；默认目录为 `evidence/captures`。媒体与 sidecar 写入会串行执行。Sidecar 完成前失败会删除部分文件；只有 latest 指针失败时则保留完整不可变媒体对供检查。试玩证据使用的规范目录检查同样阻止采集符号链接逃逸。

## 配置

`command`、`preset` 和 `exportMode` 选择 Godot 及其 Web 导出。`bundledExample` 会在构建响应中标记由部署方提供的演示项目，默认为 false。`timeoutMs`、`graceMs` 和 `maxOutputBytes` 限制进程执行与诊断。`maxBuilds` 控制保留的成功 generation，且不小于二。`evidenceDirectory` 与 `captureDirectory` 选择项目相对的记录目录。`maxEvidenceBytes`、`maxScreenshotBytes`、`maxRecordingBytes` 与 `maxRecordingDurationMs` 限制完整请求。自足的错误配置会在插件加载时失败。

## 模型体验

无，因为该适配器不添加提示区段、工具 schema 或 Session event；模型可见读取由另行组合的已记录 consumer（例如 `game_playtest_read` 与 `game_capture_read`）负责。

#### KV Cache 影响

无；该适配器不改变模型上下文。

## 已知限制与暂缓工作

- 生成的 Web 构建是临时预览，不是发布产物。
- 就绪表示导出文档已加载；后续引擎启动失败仍属于游戏或浏览器诊断。
- 屏幕采集依赖浏览器的显式显示表面选择器。只有支持 Region Capture 时才会收窄到 Game 舞台；否则保留所选标签页、窗口或屏幕。
- 录像使用浏览器提供的 WebM 编码器且只包含画面；不会采集输入事件或音频。
- 一个 Host 实例固定对应一个进程工作目录项目；另一个活跃项目需要另一个进程单元。
- 多线程 Godot Web 导出要求顶层 Harness 页面具备跨来源隔离。
