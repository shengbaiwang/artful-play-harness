# Agent Note: Project playtest evidence records

Status: implemented

English | [中文](2026-08-27-project-playtest-evidence-records.zh.md)

## Problem

Opaque browser telemetry makes a running game observable in the Game panel, but volatile samples cannot inform a later Agent turn, survive a rebuild, or support a user-authored report. Persisting every posted sample would turn high-frequency, optional instrumentation into unbounded project or Session data. Treating a browser message as model input without a logged read would also violate the model-visible-is-logged requirement. The solution must remain reusable across game types and engines while preventing a sandboxed game from writing with Harness authority.

## Decision

The engine-neutral `@deepseek-ai/dsh-playtest-evidence` library owns a version-1 record containing one explicit `pass`, `fail`, or `mixed` player judgment, optional note, play interval, preview URL, and a bounded summary of the latest accepted state, performance, and ordered logs. It validates and copies untrusted browser drafts. A trusted Host adds a UUID, creation time, adapter id, and adapter-owned generation before persistence. The format records one observation and carries no acceptance verdict computed by Harness.

The browser Client never uploads telemetry automatically. The player saves from the loaded Game view, which relays only the current validated summary. The Godot Host adapter requires a same-origin JSON request, bounds the complete body, verifies that the immutable preview generation remains active, serializes concurrent writes, and stores an immutable record plus an atomically replaced `evidence/playtests/latest.json` inside the canonical project root. A project-relative configured directory is rejected at load for lexical escape and rejected at save if canonicalization reveals a symlink escape.

The Host adapter and browser Client are separate packages and compiler faces. `client/ui-game-design` remains an ordinary browser-only Client package; `game/game-preview-godot` owns Node filesystem, subprocess, and HTTP behavior. The portable evidence library belongs to neither face and can be shared by another engine adapter and by model consumers.

`game_playtest_read` reads a selected durable record through `ctx.fs`, validates it again, and returns a compact bounded result. The model prompt requires this read before acting on saved browser feedback or telemetry. The tool call and result use the ordinary Agent loop, so the exact model-visible evidence is reconstructed from the Session log without turning the project record itself into a Session event.

## Alternatives considered

**Append every telemetry sample to the Session log.** Rejected because performance and gameplay messages can be high-frequency, optional, and privacy-sensitive. A deliberate user save provides a bounded semantic checkpoint instead of a recording stream.

**Let the sandboxed iframe post directly to the evidence endpoint.** Rejected because the opaque iframe intentionally lacks Harness same-origin authority. The Client must verify the mounted `WindowProxy`, validate fields, and relay a user-confirmed summary.

**Store playtest evidence only as Session events.** Rejected because the evidence belongs to the game project, must remain available across Sessions and tools, and may be consumed by project automation outside one conversation. The model-visible read result is logged instead.

**Put persistence and browser UI in one package.** Rejected because ordinary Client packages use one browser compiler face and cannot own Node Host code. Separate engine Host and generic Client packages also make engine replacement explicit.

**Treat a saved `pass` as release acceptance.** Rejected because the player judgment covers one preview session. Design validation, deterministic or unmanaged simulation evidence, engine diagnostics, visual review, and project-specific gates remain independent.

## Consequences

- A player can preserve actionable feedback with the exact accepted state, log tail, and performance sample for the exercised preview generation.
- Evidence persists with the game project, while model access remains bounded, validated, and logged.
- Another engine can reuse the record format and Game Client protocol with its own Host adapter and generation semantics.
- An immutable record may remain when replacing `latest.json` fails; the Host reports `SAVE_FAILED`, and project automation can inspect or reconcile the directory.
- Complete replay, video, screenshots, record aggregation, and automatic failed-QA correction remain separate capabilities. The validated-design Team bootstrap is implemented separately in [Game-development Team bootstrap](2026-08-27-game-development-team-bootstrap.md).
