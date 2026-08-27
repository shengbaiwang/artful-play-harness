# @deepseek-ai/dsh-experimental-tool-game-design

[English](README.md) | 中文

用于校验带版本 `game-design.json` 的私有模型工具。它把设计意图变成可检查产物，但不会把“文档有效”误当成“游戏可运行或视觉正确”。

## 配置

```yaml
- id: tool-game-design
  name: '@deepseek-ai/dsh-experimental-tool-game-design'
  config:
    maxDesignBytes: 1048576
    maxIssues: 200
    maxEvidenceBytes: 131072
    maxCaptureBytes: 131072
```

所有字段都必须是正安全整数。`maxDesignBytes` 是设计文件的包含式上限；`maxIssues` 限制返回诊断，而摘要保留完整计数；`maxEvidenceBytes` 限制一条完整持久试玩记录；`maxCaptureBytes` 限制一份完整采集 sidecar。

## 版本 1 文档

根对象必须包含 `version: 1`、`game` 记录，以及非空的 `pillars`、`coreLoop`、`mechanics`、`milestones`、`visualChecks`、`playtests` 和 `successMetrics` 数组。条目使用唯一的 lower-kebab-case id。机制引用支柱，核心循环步骤引用机制，视觉检查指定安全的相对图片证据路径，每个里程碑都包含正数小时预算和验收列表。

可运行的标准示例位于 [`examples/godot-game-design/prototype/game-design.json`](../../../examples/godot-game-design/prototype/game-design.json)。

## 工具

`game_design_validate` 通过 `ctx.fs` 读取路径，为“先读后改”策略记录成功观察，解析严格 UTF-8 JSON，并返回紧凑 JSON，其中包含 `valid`、稳定诊断、截断数和覆盖计数。工具要求存在所属 Agent，使相对路径从 Session 工作目录解析。

`game_playtest_read` 默认读取 `evidence/playtests/latest.json`，也可接收另一个路径。它通过 `ctx.fs` 读取，校验完整版本 1 持久记录，并返回玩家结果与备注、适配器与 generation 元数据、时长、状态 JSON、tick 与哈希、性能值及有界日志。无效、过大、缺失或非文件目标会使工具调用失败；未校验 JSON 不会作为证据进入模型。

`game_capture_read` 默认读取 `evidence/captures/latest.json`。它校验完整版本 1 sidecar，解析所引用项目媒体，要求普通文件，并在文件系统提供大小时验证其字节数，同时为两个文件记录观测。紧凑结果包含类型、content type、generation、尺寸、可选时长、字节数和解析后的媒体路径。具图像能力的路由可把返回截图路径交给 `read_image`；只有 sidecar 结果不等于视觉检查。

## 模型体验

### 设计校验策略与结果

#### 模型看到什么

一个稳定提示区段要求模型持续维护 `game-design.json`、修改后校验，在依据浏览器反馈或遥测行动前调用 `game_playtest_read`，并在引用已保存媒体前调用 `game_capture_read`。三个 schema 暴露设计校验以及可使用默认值的试玩和采集路径。其紧凑结果分离设计有效性、引擎行为、玩家判断、浏览器观测与视觉证据；任一来源都不能单独证明验收。

#### Token 影响

插件可见时，每次请求都带有固定策略和三个工具 schema。每次调用保留其路径和有界紧凑 JSON 结果。`maxIssues` 限制诊断增长，配置的文件限制与证据格式限制结果增长。

#### KV Cache 影响

只要插件配置和 schema 不变，前缀就保持稳定。校验调用与结果追加在可复用请求前缀之后。只编辑设计文件不会改变前缀，直到追加新的结果。

## 已知限制与后续工作

- 版本 1 校验覆盖和引用，不判断玩法是否有趣。
- 设计中的视觉证据路径会被校验，而采集 sidecar 还证明文件存在与大小；图片内容仍属于视觉检查。
- 试玩与采集记录每次读取一条；聚合和平衡分析暂缓。
