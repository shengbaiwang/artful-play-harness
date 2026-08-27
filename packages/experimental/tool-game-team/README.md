# @deepseek-ai/dsh-experimental-tool-game-team

English | [中文](README.zh.md)

Private model-facing intake and bootstrap over the existing durable Agent Teams seam. It turns a raw idea into a designer-owned specification task, then creates or resumes the complete design, gameplay, art, QA, and release roster only after the resulting design validates.

## Config

```yaml
- id: tool-game-team
  name: '@deepseek-ai/dsh-experimental-tool-game-team'
  config:
    provider: spawn
    context: fresh
    maxDesignBytes: 1048576
    maxEvidenceBytes: 131072
    maxIdeaChars: 16384
    maxReleaseEntries: 64
    maxReleaseTextChars: 16384
    maxReleaseManifestBytes: 1048576
```

`provider` selects the continuable-subagent provider. `context` chooses fresh teammate context or a completed Lead-history fork. The optional complete `template` config supplies deployment defaults for five role profiles and their workflow tasks; the browser Team workbench is the ordinary authoring surface. A role profile contains a generic primary and fallback `provider`/`model` route, `maxTokens`, `permissionPreset`, `requiresVision`, and `enabled`. A workflow task contains `blockedBy` role keys and advisory `writeScopes`. Design and release cannot be disabled. Cycles, repeated blockers, dependencies on disabled roles, and unresolved permission presets fail before Team mutation. The remaining fields bound complete design reads, playtest reads, raw idea input, release entry counts, release text, and existing release-manifest reads.

When the optional Settings service is composed, this plugin registers the live `game-team` namespace as one atomic active template plus up to 20 immutable browser-authored versions. A missing role samples its complete profile after creation and records it in the Lead Session. Cold resume reapplies the sampled token budget and permission preset; its primary provider/model is retained by the subagent descriptor. Later template edits do not silently migrate existing members. The Lead is the current root Session and is selected through the ordinary Session model API instead of this section.

## Raw-idea intake

`game_idea_start` is available only to an exact Team Lead with a project working directory. It accepts bounded non-empty product intent and an optional workspace-relative design path. The tool creates or resumes one stable `game-intake/v1` task, starts only `game-designer`, assigns the ready task, and tells that role to author a complete version-1 specification, run `game_design_validate`, and notify the Lead only after validation passes.

The normalized idea is retained in the durable task description as JSON-encoded product content. Repeating the same idea and path recovers the task and designer; changing the idea for an existing path fails instead of silently replacing project intent. A conflicting or durably failed designer is rejected before task creation. Creation remains prefix-recoverable if the teammate provider fails after the task is flushed.

## Bootstrap behavior

`game_team_start` is available only to the exact Team Lead in a Session with a project working directory. It accepts a workspace-relative design path, reads it through `ctx.fs`, requires the complete version-1 design validator to pass, and records the successful filesystem observation before changing Team state. Absolute or escaping paths and invalid, missing, oversized, non-file, or malformed designs create neither members nor tasks.

The default template creates five immutable roster names: `game-designer`, `gameplay-engineer`, `art-director`, `qa-playtester`, and `release-integrator`. An edited template may omit enabled gameplay, art, or QA roles and may change dependencies and write scopes while keeping design and release. The default primary tasks form this DAG:

```text
design and acceptance
        |
        +------> simulation and gameplay ----+
        |                                    |
        +------> art and presentation -------+--> automated and browser playtest --> feedback correction and delivery
```

Task descriptions require project inspection, advisory write scopes, focused checks, evidence-backed reporting, and no weakening of acceptance. The first ready task is assigned to the designer. Each role prompt waits for its task to become ready, claims it, works within its scopes, completes it only with evidence, and reports to the Lead. The QA role leaves failures incomplete and routes them to the responsible role; the release integrator reads persisted feedback, coordinates corrections, checks the outgoing version, and records a rollback point.

## Retry and recovery

The fixed task subjects and roster names are retry keys. A repeated call reuses matching non-deleted tasks and matching active roster records, creates only missing entries, and reassigns a ready unowned task. An existing inactive role with unfinished work receives a durable wakeup. A conflicting roster name fails before mutation; a durably failed role requires a new root Session because Team names are immutable.

Creation is not transactional across the entire roster and DAG. Every durable mutation is individually flushed by Agent Teams, so cancellation or provider failure may leave a valid prefix. Repeating the same call resumes that prefix. The tool never deletes or silently rewrites user-edited tasks.

The optional `/game-team-start [path]` Host command executes `game_team_start` for browser startup without duplicating its validation or mutation logic. `/game-team-fallback <role>` records a manual route override and wakes the selected active or cold teammate. A model request failure automatically records the same fallback event and retries on the sampled fallback route. The `gameTeam` Session projection folds the configured game roster, `game-dev/v1` tasks, readiness, owners, and latest fallback activations for the browser workbench.

## Failed-feedback routing

`game_feedback_route` is Lead-only and defaults to `evidence/playtests/latest.json`. It validates the complete durable record before Team mutation. A `pass` result records the filesystem observation and creates no work. A `fail` or `mixed` result requires the fixed development roster and uses the branded evidence ID as the retry key for one gameplay correction task and one dependent independent QA re-test task.

The ready correction is assigned to `gameplay-engineer` and delivered as a durable wakeup. The re-test remains blocked until correction completion. Repeating the call after completion assigns and wakes `qa-playtester`; the QA description requires a rebuilt browser preview plus new playtest and capture evidence. `release-integrator` receives a durable hold notice when the pair is first created. Repeated calls reuse the same subjects and never duplicate tasks for one evidence record.

## Versioned delivery

`game_release_prepare` is available to the Team Lead and `release-integrator` after the design, gameplay, art, and QA tasks are completed. It validates the current version-1 design and every project-relative artifact and evidence file, records each file's filesystem version and reported size, and writes an immutable version-1 JSON manifest with a release label, rollback ref, concrete rollback instructions, and optional notes.

The default `game-release-<version>.json` path is project-relative. A first call uses create-if-absent publication; an identical retry reads and returns the existing manifest, while changed files or metadata cannot overwrite the version. The tool records all file observations in the caller Session. It inventories already-built artifacts but does not invent or run a platform packaging command.

## Model Experience

### Game-development team bootstrap

#### What the model sees

One stable prompt section instructs an authorized Lead to call `game_idea_start` for raw intent, wait for a validated specification, call `game_team_start`, treat repeated calls as recovery, route non-passing browser evidence with `game_feedback_route`, and publish accepted artifacts through `game_release_prepare`. The four schemas expose bounded idea text, design paths, a defaultable playtest path, and explicit release inventory and rollback fields. Results identify the current durable stage and its recovery action.

#### Token effect

The fixed policy and four tool schemas are present on every request where the plugin is visible. Intake, routing, and release append compact results; each bootstrap appends one bounded result with five roster names and five task summaries. Team role prompts and later collaboration messages belong to their own Sessions.

#### KV Cache effect

Prefix-stable while provider, context mode, schema, and policy remain unchanged. Bootstrap calls and their durable Team events append after the reusable request prefix.

## Known Limitations and Deferred Work

- The available role vocabulary is fixed; templates may enable roles and edit their DAG but cannot define a new role kind.
- Team templates apply Harness-wide and prospectively; they do not migrate existing teammates or vary by project.
- One designer resolves raw-idea ambiguity inside the durable task; the intake does not conduct a separate user interview or compare several competing designs.
- Task readiness does not itself start an inactive role; role prompts wait while active, and a repeated bootstrap wakes inactive unfinished roles.
- Team records and release manifests coordinate shared work but do not replace Git review, permission approval, build, test, signing, or distribution mechanisms.
- Routing creates one correction/re-test pair per non-passing record; it does not infer the responsible subsystem, merge related failures, or decide that a new pass is sufficient for release.
