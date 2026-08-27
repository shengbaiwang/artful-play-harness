# Agent Note: 不透明游戏预览遥测

Status: implemented

[English](2026-08-27-opaque-game-preview-telemetry.md) | 中文

## 问题

隔离的 Godot Web 预览保护了 Harness 权限，但在其 canvas 内部发生的试玩对外层开发控制台不可见。引擎日志、玩法状态和帧性能留在不透明来源 iframe 中时，无法支持反馈闭环。授予同源访问会暴露 Harness 应用状态，而接受任意页面消息又会让无关 window 伪造游戏证据或耗尽浏览器内存。

## 决策

Game 视图接受一套由 `protocol: "dsh-game-preview"` 和 `version: 1` 标识的小型引擎无关 `postMessage` 协议。每条状态、日志和性能消息都携带来自同一单调递增流的非负序号。状态消息携带有界 JSON 以及可选 tick 和状态哈希字段；日志消息携带四种级别之一和有界文本；性能消息携带有限非负的 FPS、帧耗时和可选内存值。

接收 Client 首先要求 `MessageEvent.source` 等于当前已挂载预览 iframe 的 `WindowProxy`，然后在不可信的浏览器消息边界校验每个字段。它不使用 `origin` 作为身份，因为刻意放入 sandbox 的 iframe 具有不透明来源。状态校验会拒绝循环、不支持对象，以及过量的深度、项目数、字符串长度和 UTF-8 大小。Client 也会拒绝过时序号、未知协议版本、无效性能数值和过长日志文本。

一个已挂载 generation 只保留最新状态和性能样本以及 50 条日志，其中最新八条会被呈现。成功重新构建时，会在替代 iframe 建立它的序号之前清空已保留样本。样本只留在 Client 内存，不产生自动 Host 请求、Session event、模型可见输入、录制或验收结果。独立的[显式试玩证据保存](../architecture/2026-08-27-project-playtest-evidence-records.zh.md)可持久化一份由用户确认的有界摘要。

Godot prototype 通过项目自有 `JavaScriptBridge` 调用实现相同通用协议。它发送 Pulse Forge 状态和操作日志以及周期性性能样本，在不把游戏专属规则移入 Harness 的前提下演示适配器。组装 Web 测试的 exporter 也独立于 Godot 发送同一协议，通过真实不透明 iframe 证明来源隔离的接收、呈现、操作更新和 generation 重置。

## 考虑过的替代方案

**添加 `allow-same-origin` 并校验已导出资产 URL。** 拒绝，因为这会让实验性游戏代码读取 Harness DOM 状态，并借用 Harness 权限调用同源 endpoint。

**从父页面捕获浏览器 console 和 performance API。** 拒绝，因为不透明 iframe 会阻止可靠的父页面检查，console 文本没有稳定的游戏状态字段，引擎专属性能 hook 也会让 Client 与单一运行时耦合。

**把每个样本上传到 Host 或 Session 日志。** 拒绝，因为在产品具有录制和同意策略之前，高频性能和玩法样本会引入无界持久数据和模型可见隐私问题。

**使用 Godot 专属概念定义协议。** 拒绝，因为预览层必须支持多种引擎和游戏类型；项目适配器负责把引擎状态转换为通用状态、日志和性能消息。

## 结果

- 浏览器试玩可以暴露结构化当前状态、日志和性能，而无须削弱 iframe 隔离。
- 不同游戏可以逐步选择接入，也可省略确定性 tick 或状态哈希；协议不要求严格确定性。
- 消息上限和来源检查防止无关 window、异常值和持续日志流成为可信或无界面板状态。
- 未保存样本会在重新构建、导航或进程退出时消失，且不能证明发布标准。显式玩家反馈与有界模型可读摘要使用独立项目证据 capability；完整录制与视频仍暂缓。
