# @deepseek-ai/dsh-client-ui-game-team

English | [中文](README.zh.md)

Browser workbench for configuring and operating a reusable game-development Agent Team. It contributes a `Team` conversation view between `Trajectory` and `Game` and reads the live per-session model directory, so every composed adapter appears without provider-specific UI code. GLM, Qwen, OpenRouter, DeepSeek, and later providers work when their adapters advertise routes through the common catalog.

The Lead selector changes the current Session immediately through `session.selectModel`. Each derived role has a primary route, optional fallback route, output-token budget, permission preset, vision requirement, and enabled state. The Workflow section edits role dependencies and advisory write scopes. Design and release remain required; the Host rejects cycles, duplicate blockers, and dependencies on disabled roles.

Save atomically replaces the active template and prepends an immutable snapshot to a bounded history. The Versions section compares every snapshot with the current draft and rolls back by committing the selected snapshot as a new version. The `game-team` settings namespace is owned by `dsh-experimental-tool-game-team`; users do not edit YAML.

Preflight joins the live model directory with provider activation, configured credential references, advertised image-input and output-limit metadata, available permission presets, the editable task graph, and a real Godot Web export probe. Errors block Start; unknown provider metadata stays visible as a warning. Start executes `/game-team-start`, which reaches the existing `game_team_start` tool, Agent Teams roster, and durable task DAG. The right rail reads the `gameTeam` Session projection for members, task status, ownership, readiness, and active fallback routes.

Automatic model-request failure switches to the role's saved fallback. An explicit fallback button executes `/game-team-fallback <role>` and wakes active or cold teammates on that route. Saved primary, budget, and permission edits remain prospective for existing members; the explicit fallback control is the supported live override.

The layout uses a macOS-style source list, toolbar, and inspector structure with compact Braun-style indexed controls, precise borders, status lamps, and mechanical button states. The package scopes the requested light palette to its page and does not change the product theme globally.

## Model Experience

Indirectly, through logged Host commands whose game-team Host plugin owns child creation, role-profile snapshots, fallback events, and the runtime projection.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- Role templates are Harness-wide rather than project-specific.
- Saved primary, budget, and permission edits do not migrate existing teammates; an explicit fallback switch is the only live route change.
- A provider that omits modality or output-limit metadata produces a visible warning instead of an inferred capability result.
- A remote, non-loopback browser renders the settings namespace as unavailable because settings writes are local-only.
