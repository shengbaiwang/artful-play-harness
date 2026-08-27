# 试玩证据格式

[English](README.md) | 中文

`@deepseek-ai/dsh-playtest-evidence` 定义浏览器预览适配器与 Harness consumer 共用的引擎无关、带版本试玩与浏览器采集记录。它是不提供 Cordis service 的直接库。这些记录保存观测，不表示发布验收。

## 版本 1

浏览器编写的 `PlaytestEvidenceDraft` 包含不可变预览 URL、开始与结束时间戳、`pass`、`fail` 或 `mixed` 结果、可选备注与遥测摘要。遥测使用一个共享 sequence 水位，可选包含状态和性能样本，并最多保留 50 条严格有序日志。状态样本可携带 tick 和状态哈希，并保存最多八层、2,000 个值、每字符串 4,096 字符且 UTF-8 编码后不超过 32 KiB 的 JSON。备注上限为 16 KiB。

可信 Host 调用 `createPlaytestEvidenceRecord` 添加 UUID、创建时间、适配器 id 与适配器自有 generation。`parsePlaytestEvidenceDraft` 校验并复制不可信浏览器值；`parsePlaytestEvidenceRecord` 在持久化或工具接缝重新完整校验。两者都拒绝未知字段和不支持的版本。该包导出 TypeScript 值而不定义存储策略：适配器决定文件名、原子性、保留周期和项目隔离。

返回前会复制状态快照与备注，因此调用方可保留解析值而不共享浏览器自有的可变对象。适配器 id 和 generation 使用有界可移植标识符；`PlaytestEvidenceId` 带有 brand，防止误用其他跨包 id。

## 浏览器采集版本 1

`GameCaptureEvidenceDraft` 携带不可变预览 URL、`screenshot` 或 `video` 类型、匹配的 `image/png` 或 `video/webm` content type、正数有界尺寸，以及仅录像可用的正时长。可信 Host 添加带 brand 的 UUID、创建时间、适配器 id、generation、项目相对媒体路径与正字节数。截图路径以 `.png` 结尾，录像路径以 `.webm` 结尾。

`parseGameCaptureEvidenceDraft` 在接受字节前校验不可信浏览器元数据。`createGameCaptureEvidenceRecord` 再校验 Host 元数据，`parseGameCaptureEvidenceRecord` 在持久化与工具接缝重复完整 sidecar 校验。记录刻意存储元数据而不存媒体字节；适配器负责签名、字节限制、原子持久化与 latest 指针策略。

## 模型体验

无，因为该包只定义并校验数据，任何模型可见读取都由已记录 consumer 负责。

#### KV Cache 影响

无；该库不改变模型上下文。

## 已知限制与暂缓工作

- 试玩版本 1 保存遥测摘要，而不是完整指令回放或逐帧轨迹。
- 采集版本 1 描述 PNG 或 WebM 文件，但不认证其内容；持久化 Host 校验媒体签名，读取方验证项目文件。
- 玩家结果是该次试玩的证据，不是 Harness 计算的结论。
- 时钟信任与适配器 generation 语义属于创建记录的 Host。
- 记录保留、索引、迁移和聚合仍由 consumer 负责。
