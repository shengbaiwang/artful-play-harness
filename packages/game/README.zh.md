# 游戏开发原语

[English](README.md) | 中文

本组收录由游戏开发集成共享的引擎无关机制。游戏项目和插件仍各自保有玩法状态、规则、内容、渲染和引擎适配器。

| 包 | 职责 | `ctx` 键 |
|---|---|---|
| [`game-simulation/`](game-simulation/README.zh.md) | 指令、可选固定 tick、种子随机数、检查点、回放、状态哈希和场景执行 | 库；无 |
| [`playtest-evidence/`](playtest-evidence/README.zh.md) | 带版本的玩家判断与有界预览遥测记录 | 库；无 |
| [`game-preview-godot/`](game-preview-godot/README.zh.md) | Godot Web 导出、临时 generation 托管与项目证据持久化 | Web/subprocess consumer；无 |
