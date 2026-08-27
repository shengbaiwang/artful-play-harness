# Game-development feedback loop

English | [中文](game-development.zh.md)

The reusable game-development layer separates four kinds of ownership:

| Unit | Reusable responsibility | Per-game responsibility |
|---|---|---|
| `game-simulation` | Commands, optional fixed ticks, seeded randomness, checkpoints, replay, state hashes, scenario execution | State, command and event unions, gameplay transitions, AI, level and victory rules |
| `playtest-evidence` | Versioned player judgment, bounded telemetry, and browser-capture sidecars | Instrumentation fields inside the game-state snapshot |
| Engine preview Host | Build lifecycle, temporary generation serving, project playtest and media persistence | Export preset, engine project, scenes, resources, runtime presentation |
| Game Client | Isolated playable iframe, telemetry, feedback, and explicit screen-share capture controls | Browser input conversion and emitted game observations |
| `experimental/tool-game-team` | Raw-idea designer intake, validated design to durable role DAG, and evidence-keyed correction/re-test routing | Project-specific design decisions, implementation, assets, evidence, and delivery |
| `client/ui-game-team` | Provider-neutral role profiles, workflow editing, startup checks, version history, and Team runtime projection | The selected template, role routes, budgets, permissions, and project design path |

The Godot adapter is `game-preview-godot`. It is composed with the browser-only `client/ui-game-design`; another engine can implement the same build and evidence endpoints or provide another Client without changing the simulation or evidence formats.

## Observation flow

```text
game project -> Web export -> opaque iframe -> validated telemetry in browser memory
                                      |
                                      +-> explicit player judgment -> evidence/playtests/<record>.json
                                      |                                      |
                                      +-> browser-authorized PNG/WebM -> evidence/captures/<media + sidecar>
                                                                                  |
                                      logged game_playtest_read / game_capture_read tool results -> model
                                                                                  |
                                              fail or mixed -> correction task -> independent QA re-test
```

The iframe cannot use Harness same-origin authority. The Client is the trusted relay: it accepts messages only from the currently mounted frame, validates and bounds them, and sends one summary only after the player chooses to save. Screenshot and recording controls separately invoke the browser display-surface chooser, so capture authority never comes from the iframe. The Host verifies the active generation, metadata, media signature, and configured limits before persisting inside the canonical project root. The model reads durable sidecars through `ctx.fs`; ordinary tool calls and results make model-visible metadata reconstructable from the Session log, while screenshot pixels require a logged `read_image` call.

Browser telemetry, deterministic replay, engine diagnostics, screenshots, and player judgment answer different questions. None alone establishes milestone or release acceptance. Project automation combines the required checks declared by that game's design and rules.

## Process cells

One active game uses one project-root process cell: one DSH Host, one working directory, one engine/MCP connection, and one set of temporary preview generations. Multiple games reuse the overlay in separate processes. This keeps relative filesystem access, persisted Sessions, evidence, ports, and engine lifecycle aligned without introducing a mutable global project selector.

## Team bootstrap

`game_idea_start` and `game_team_start` form a two-stage experimental consumer over the existing Agent Teams service. An exact Team Lead can first supply bounded raw product intent: the intake creates one durable designer task and starts only the game designer, whose acceptance requires a complete version-1 design that passes `game_design_validate`. The Lead then supplies that project-relative design path to `game_team_start`; bootstrap validates it before any full-roster mutation, preflights reserved role-name conflicts and durable failures, then creates the gameplay engineer, art director, QA playtester, and release integrator around the reused designer plus their dependency-ordered tasks. Stable paths, role names, and task subjects make repeated calls recovery operations rather than second teams.

The bootstrap does not replace Agent Teams, project permissions, source control, build policy, review, or rollback. It composes those existing facilities into one game-development starting graph. `game_feedback_route` extends that graph after a validated `fail` or `mixed` browser record: it de-duplicates by evidence ID, assigns a gameplay correction, blocks an independent QA re-test on that correction, wakes each owner when ready, and notifies release integration to hold delivery. A passing record creates no remediation work. After design, gameplay, art, and QA tasks complete, `game_release_prepare` validates current artifacts and evidence and publishes an immutable versioned manifest with file versions and explicit rollback instructions; identical retries resume, while drift cannot overwrite the release record.

The Team conversation view edits the same Host-owned configuration without YAML. Each derived role has a generic primary/fallback route, request budget, permission preset, vision requirement, and enabled state; the workflow editor controls blockers and advisory write scopes. Preflight checks live provider credentials and advertised capabilities, the role DAG, permission presets, and a real Godot Web export before `/game-team-start` is admitted. Saved templates retain bounded immutable history, while the runtime rail projects Agent Teams members, tasks, ownership, readiness, and fallback activations. Role-profile snapshots in the Lead Session preserve budgets, permissions, and automatic fallback across teammate cold resume.

## Current closure

The runnable [`godot-game-design`](../../examples/godot-game-design/README.md) example proves keyless raw-idea designer intake, design validation, durable five-role Team bootstrap with retry, logged playtest and capture reads, evidence-keyed correction routing, immutable release-manifest publication, a real Godot-project behavior script, and an assembled browser path that exports a Web generation, plays it, receives state/log/performance messages, saves player feedback, captures PNG or WebM through browser authorization, and rebuilds. Automatically selecting the responsible subsystem beyond the default gameplay owner, aggregating related records, comparing multiple design concepts, and platform-specific packaging, signing, and distribution remain later workflow layers.
