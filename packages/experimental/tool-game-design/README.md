# @deepseek-ai/dsh-experimental-tool-game-design

English | [中文](README.zh.md)

Private model-facing validator for a versioned `game-design.json`. It turns design intent into a checkable artifact without claiming that a valid document proves the game runs or looks correct.

## Config

```yaml
- id: tool-game-design
  name: '@deepseek-ai/dsh-experimental-tool-game-design'
  config:
    maxDesignBytes: 1048576
    maxIssues: 200
    maxEvidenceBytes: 131072
    maxCaptureBytes: 131072
```

All fields are positive safe integers. `maxDesignBytes` is the inclusive design-file cap; `maxIssues` limits returned diagnostics while the summary retains complete counts; `maxEvidenceBytes` caps one complete persisted playtest record; `maxCaptureBytes` caps one complete capture sidecar.

## Version 1 document

The root requires `version: 1`, a `game` record, and non-empty `pillars`, `coreLoop`, `mechanics`, `milestones`, `visualChecks`, `playtests`, and `successMetrics` arrays. Entries use unique lower-kebab-case ids. Mechanics reference pillars, core-loop steps reference mechanics, visual checks name safe relative image evidence, and every milestone carries a positive hour budget and acceptance list.

The runnable canonical example is [`examples/godot-game-design/prototype/game-design.json`](../../../examples/godot-game-design/prototype/game-design.json).

## Tools

`game_design_validate` reads the supplied path through `ctx.fs`, records the successful observation for read-before-edit policy, parses strict UTF-8 JSON, and returns compact JSON with `valid`, stable issues, truncation count, and coverage counts. It requires an owning Agent so relative paths resolve from the Session cwd.

`game_playtest_read` defaults to `evidence/playtests/latest.json` and may receive another path. It reads through `ctx.fs`, validates the complete version-1 durable record, and returns player outcome and note, adapter and generation metadata, duration, state JSON, tick and hash, performance values, and bounded logs. Invalid, oversized, missing, or non-file targets fail the tool call; unvalidated JSON never reaches the model as evidence.

`game_capture_read` defaults to `evidence/captures/latest.json`. It validates the complete version-1 sidecar, resolves the referenced project media, requires a regular file, verifies its byte length when the filesystem reports one, and records observations for both files. The compact result includes kind, content type, generation, dimensions, optional duration, byte count, and the resolved media path. An image-capable route can pass a returned screenshot path to `read_image`; a sidecar result alone is not visual inspection.

## Model Experience

### Design validation policy and result

#### What the model sees

One stable prompt section instructs the model to keep `game-design.json` current, validate it after changes, call `game_playtest_read` before acting on browser feedback or telemetry, and call `game_capture_read` before citing saved media. The three schemas expose design validation and defaultable playtest and capture paths. Their compact results keep design validity, engine behavior, player judgment, browser observation, and visual evidence separate; no one source proves acceptance.

#### Token effect

The fixed policy and three tool schemas are present on every request where the plugin is visible. Each call retains its path and bounded compact JSON result. `maxIssues` caps diagnostic growth, while the configured file limits and evidence formats bound result growth.

#### KV Cache effect

Prefix-stable while the plugin configuration and schema remain unchanged. Validation calls and results append after the reusable request prefix. Editing the design file alone does not change the prefix until a new result is appended.

## Known Limitations and Deferred Work

- Version 1 validates coverage and references, not whether a mechanic is enjoyable.
- Visual-evidence paths in the design are validated, while capture sidecars additionally prove file presence and size; image content still belongs to vision checks.
- Playtest and capture records are read one at a time; aggregation and balance analysis are deferred.
