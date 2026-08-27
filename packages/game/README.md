# Game development primitives

English | [中文](README.zh.md)

This group contains engine-neutral mechanics shared by game-development integrations. Game projects and plugins keep their own gameplay state, rules, content, rendering, and engine adapters.

| Package | Role | `ctx` key |
|---|---|---|
| [`game-simulation/`](game-simulation/README.md) | Commands, optional fixed ticks, seeded randomness, checkpoints, replay, state hashes, and scenario execution | Library; none |
| [`playtest-evidence/`](playtest-evidence/README.md) | Versioned player judgment and bounded preview-telemetry records | Library; none |
| [`game-preview-godot/`](game-preview-godot/README.md) | Godot Web export, temporary generation serving, and project evidence persistence | Web/subprocess consumer; none |
