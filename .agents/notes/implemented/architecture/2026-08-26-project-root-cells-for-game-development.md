# Agent Note: Project-root process cells for game development

Status: implemented

English | [中文](2026-08-26-project-root-cells-for-game-development.zh.md)

## Problem

The [Godot game-design composition](../feature/2026-08-26-godot-game-design-prototype.md) is reusable only if platform configuration does not contain one game's path or state. A single loaded MCP client owns one server process, connection lifecycle, and discovered tool set, while each Godot editor owns project-specific ports and runtime state. Treating one DSH Host as a transparent multi-project router would let a Session working directory, an MCP server working directory, and the connected editor identify different projects.

## Decision

The shared Godot platform overlay contains no game path. The DSH process working directory is the project identity: filesystem tools and `game_design_validate` resolve there, the Godot MCP subprocess starts there and receives it as `GODOT_MCP_PROJECT_PATH`, and Session persistence records it through the existing working-directory field.

One active game uses one process cell consisting of one project root, one DSH process, one Godot MCP server, and one Godot editor. Concurrent games reuse the same overlay in separate process cells and use distinct Web, editor, runtime, and GDScript LSP ports. They may share one DSH home because persisted Sessions remain partitioned by their recorded project working directories.

The platform owns Agent composition, validation behavior, MCP transport defaults, and cross-project verification. Each game repository owns `game-design.json`, `project.godot`, scenes, scripts, assets, playtests, editor metadata, and acceptance evidence. The sample prototype demonstrates that interface but is not a platform runtime dependency.

## Alternatives considered

**Select a project with an environment variable.** Rejected because two authorities could disagree: DSH filesystem operations would still use the Session working directory while Godot MCP used the override. Removing the second path makes an incorrect launch fail visibly instead of silently crossing projects.

**Route multiple projects through one loaded DSH Host.** Rejected because generic MCP discovery, tool generations, and connection lifetime belong to the plugin instance rather than an individual Session. Retargeting only tool calls would separate a tool schema from the server and editor that produced it. A session-aware MCP multiplexer would be a separate capability, not configuration in this example.

**Give every project a copy of the platform configuration.** Rejected because Agent, validator, and MCP policy changes would drift across game repositories. An absolute overlay path allows each project process to reuse the same platform version unchanged.

## Consequences

- Two games can run concurrently without crossing design files, MCP working directories, or Session project identities; a keyless e2e test launches two real DSH processes against distinct temporary projects and one shared DSH home.
- Opening another game in an existing Host does not retarget its Godot tools. The operator starts another process cell or restarts the existing one from the new project root.
- Concurrent editors require distinct ports. This operational cost preserves the generic MCP client's existing ownership and lifecycle rules.
- Stronger account or settings isolation can still use separate DSH homes, but project isolation does not require duplicated profiles.
- While the validator remains private under `packages/experimental`, the platform overlay launches through the repository source CLI; promotion into the published CLI dependency closure is a separate release decision.
