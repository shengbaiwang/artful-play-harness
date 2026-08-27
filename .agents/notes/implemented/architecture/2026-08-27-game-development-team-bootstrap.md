# Agent Note: Game-development Team bootstrap

Status: implemented

English | [中文](2026-08-27-game-development-team-bootstrap.zh.md)

## Problem

Agent Teams already provide a durable roster, dependency-aware tasks, peer mailboxes, continuation, and recovery, but a valid game design still leaves the Lead to invent roles, task ordering, write scopes, and retry behavior in prose. That makes every game project repeat orchestration policy and makes partial startup difficult to recover consistently. The game workflow needs one reusable transition from validated project input to collaboration state without moving per-game rules into the Harness or weakening the Team service's generic ownership.

## Decision

`@deepseek-ai/dsh-experimental-tool-game-team` is a separate model-facing consumer over `ctx.agentTeams`, `ctx.fs`, `ctx.tools`, and `ctx.systemPrompt`. It does not add game behavior to Agent Teams or change the Agent loop. An exact Team Lead calls `game_team_start` with a project-relative design path from a Session that has a working directory.

The tool reads through `ctx.fs`, bounds and decodes strict UTF-8 JSON, runs the complete version-1 game-design validator, and records the successful filesystem observation before Team mutation. It then preflights every reserved role name for responsibility conflicts or durable failure. Missing files, directories, malformed or invalid designs, absolute or escaping paths, missing project roots, conflicting responsibilities, and failed reserved roles therefore create no new tasks or members.

Version 1 defines five reusable role slots: game designer, gameplay engineer, art director, QA playtester, and release integrator. The active template selects the enabled slots and configures their shared task dependencies and advisory write scopes. The default DAG is design and acceptance; parallel gameplay/simulation and art/presentation work; automated and browser playtest; then feedback correction and delivery. Task descriptions point every role back to the game-owned design and acceptance evidence. Advisory write scopes coordinate the shared checkout but do not replace filesystem permission or source-control policy.

Tasks are created in dependency order before members so each role prompt can name its durable primary task. The first ready task is assigned to the designer. Blocked roles inspect and wait on shared task state, claim only ready work, and report evidence through Team messages. The bootstrap does not automatically convert a failed QA report into new correction tasks or drive another verification cycle.

Stable `game-dev/v1` task subjects and fixed role names are retry keys. A repeated call reuses matching durable state, creates missing suffixes, assigns newly ready unowned tasks, and wakes inactive unfinished existing roles. Agent Teams do not provide a transaction across all roster and task writes, so an interruption may leave a valid durable prefix; retry is the recovery mechanism rather than rollback of already persisted facts.

The optional `game-team` settings namespace atomically owns one active template and bounded immutable history. Each derived-role profile has a generic primary/fallback LLM route, request budget, permission preset, vision requirement, and enabled state; each workflow task has role blockers and advisory write scopes. The browser Team workbench reads the same dynamic model directory as Session model selection, edits these profiles and the DAG through Settings, and switches the Lead through the current Session model API. GLM, Qwen, OpenRouter, and other adapters therefore enter through the common catalog rather than role-specific provider code. A missing member records its sampled profile in the Lead Session so cold resume restores its budget and permission and request failure can retry on its fallback. Existing members do not silently adopt later primary-profile edits; an explicit fallback command records the supported live route override.

The browser preflight joins live provider and credential state, advertised vision/output metadata, permission presets, workflow validation, and a real Godot Web export. Start reaches `game_team_start` through a Host command, while the `gameTeam` projection exposes roster members, task state, ownership, readiness, and fallback activations. The UI keeps provider-specific setup outside role code and refuses start on known readiness errors.

The runnable Godot example composes the tool with the real Agent Teams and spawn provider. A keyless Loader test and assembled Session snapshot prove one model call creates five child Sessions and the dependency graph, while a repeated package-level integration call creates no duplicates.

## Alternatives considered

**Put the roster in the design validator.** Rejected because document validation is read-only and reusable without Agent Teams. Team mutation is a distinct authorized action with different services, failures, and recovery semantics.

**Teach Agent Teams about game roles.** Rejected because roster, task, mailbox, and continuation semantics are domain-neutral. Game-development policy belongs in a consumer plugin and other domains should be able to compose different graphs.

**Spawn members first and send task text only in prompts.** Rejected because prompts are not shared durable work state. Creating tasks first gives every role an exact task id, dependencies, owner state, and recoverable history.

**Delete a partial team and restart.** Rejected because durable child Sessions and task events are facts, and deleting them would discard evidence or race live work. Idempotent reuse preserves the valid prefix and fails loud on incompatible state.

**Create one universal game implementation task.** Rejected because design, gameplay, presentation, QA, and release have different evidence and can evolve independently. The default five-slot DAG exposes safe parallelism without moving game-specific logic into the platform.

## Consequences

- A valid design can start a durable, inspectable configured subset of the five game-development role slots through one model tool call.
- Multiple game types reuse the orchestration template while keeping gameplay state, rules, AI, levels, and presentation in their own projects.
- Retry repairs interrupted startup without duplicating compatible roles or tasks; incompatible or failed reserved roles require a new root Session.
- All teammates share the same working directory, permission policy, build tools, version state, and review process supplied by the surrounding Harness composition.
- The Team workbench provides one inspectable control surface for the Lead and five configurable derived-role slots while preserving provider-neutral model registration.
- Saved role templates apply to later creation across the Harness; project-specific templates and migration of existing teammates remain separate work.
- Raw-idea conversion, failed-QA correction tasks, browser capture, and immutable release manifests are composed workflow layers; automatic subsystem selection, aggregate re-verification, signing, and distribution remain separate work.
