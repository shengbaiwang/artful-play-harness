# Agent Note: Evidence-based Godot game-design prototype

Status: implemented

English | [中文](2026-08-26-godot-game-design-prototype.zh.md)

## Problem

A model can produce a plausible game-design document, modify a Godot project, and describe a successful result without those three claims agreeing. Prompt-only criteria are not stable automation input, an engine run does not prove the intended player experience, and a screenshot does not prove the underlying state transitions. The first game-design composition needs separate evidence for design completeness, deterministic behavior, live editor behavior, and visual presentation.

## Decision

Add the private `@deepseek-ai/dsh-experimental-tool-game-design` Consumer plugin. Its `game_design_validate` tool reads a bounded, strict UTF-8 JSON file through `ctx.fs`, validates version 1 of the design record, and returns stable diagnostics plus coverage counts. Version 1 requires the game promise, pillars, core loop, referenced mechanics, budgeted milestones, visual checks with safe relative evidence paths, deterministic playtests, and success metrics. The tool emits the successful filesystem observation so the existing read-before-edit policy remains authoritative. It creates no session event because the existing tool-call and tool-result events already reconstruct everything shown to the model.

The runnable `examples/godot-game-design` composition keeps each evidence producer independent: Kimi is the main model route, a fixed `deepseek-v4-flash-vision-exp` one-shot subagent reviews saved images, the generic MCP client connects to the external Godot MCP Toolkit, and the Godot project owns its deterministic state-machine test. The MCP bridge starts read-only and requires an explicit environment change for mutation. The main route resolves `kimi-k3` through the installed pi-ai `moonshotai` catalog, preserving that catalog's endpoint and model capability metadata; `DSH_KIMI_MODEL` may select another catalog id.

## Alternatives considered

- Encode the design standard only in the main persona. Rejected because prompt prose cannot provide stable issue codes, reference validation, file-size limits, or CI-readable counts.
- Let the vision model judge the whole prototype. Rejected because screenshots cannot establish hidden state transitions, rejection behavior, budgets, or reference consistency.
- Vendor a Godot MCP implementation into DSH. Rejected because the generic MCP capability already owns transport and tool projection, while the maintained community plugin owns Godot version adaptation and editor integration.
- Enable MCP mutation by default. Rejected because observation and recovery must be learned before an external editor tool receives write authority.

## Consequences

- A valid design record is necessary but never sufficient: acceptance also requires Godot parsing, deterministic playtest output, live runtime checks, visual evidence, and human budget ownership.
- The schema can reject missing or inconsistent evidence plans, but only the external engine and visual-review paths prove that the planned evidence exists and matches the build.
- Godot, the editor toolkit, provider credentials, and experimental model access remain deployment prerequisites; repository checks self-report when those external components are absent.
- Numeric balancing, persisted telemetry, asset production, release export presets, and production input handling remain outside the first vertical slice.
- The opt-in [isolated Game preview console](2026-08-26-isolated-game-preview-console.md) provides browser play plus bounded in-memory [preview telemetry](2026-08-27-opaque-game-preview-telemetry.md); it does not replace the independent Godot runtime or visual-evidence checks.
