# Agent Note: Opaque game-preview telemetry

Status: implemented

English | [中文](2026-08-27-opaque-game-preview-telemetry.zh.md)

## Problem

The isolated Godot Web preview protects Harness authority, but play inside its canvas is otherwise invisible to the surrounding development console. Engine logs, gameplay state, and frame performance cannot support a feedback loop when they remain inside an opaque-origin iframe. Granting same-origin access would expose Harness application state, while accepting arbitrary page messages would let unrelated windows spoof game evidence or exhaust browser memory.

## Decision

The Game view accepts a small engine-neutral `postMessage` protocol identified by `protocol: "dsh-game-preview"` and `version: 1`. Every state, log, and performance message carries one non-negative sequence number from a shared monotonically increasing stream. State messages carry bounded JSON plus optional tick and state-hash fields; log messages carry one of four levels and bounded text; performance messages carry finite non-negative FPS, frame-time, and optional memory values.

The receiving Client first requires `MessageEvent.source` to equal the currently mounted preview iframe's `WindowProxy`, then validates every field at the untrusted browser-message boundary. It does not use `origin` as identity because the deliberately sandboxed iframe has an opaque origin. State validation rejects cycles, unsupported objects, excessive depth, item count, string length, and UTF-8 size. The Client also rejects stale sequence numbers, unknown protocol versions, invalid metrics, and oversized log text.

One mounted generation keeps only the latest state and performance samples plus 50 logs, of which the newest eight are rendered. A successful rebuild clears the retained samples before the replacement iframe can establish its sequence. Samples remain Client memory and create no automatic Host request, Session event, model-visible input, recording, or acceptance result. A separate [explicit playtest-evidence save](../architecture/2026-08-27-project-playtest-evidence-records.md) can persist one user-confirmed bounded summary.

The Godot prototype implements the same generic protocol through project-owned `JavaScriptBridge` calls. It emits Pulse Forge state and action logs plus periodic performance samples, demonstrating the adapter without moving game-specific rules into Harness. The assembled Web test exporter emits the same protocol independently of Godot and proves source-isolated receipt, rendering, interaction updates, and generation reset through a real opaque iframe.

## Alternatives considered

**Add `allow-same-origin` and validate the exported asset URL.** Rejected because it would let experimental game code read Harness DOM state and invoke same-origin endpoints with Harness authority.

**Capture browser console and performance APIs from the parent page.** Rejected because the opaque iframe prevents reliable parent inspection, console text has no stable game-state fields, and engine-specific performance hooks would couple the Client to one runtime.

**Upload every sample to the Host or Session log.** Rejected because high-frequency performance and gameplay samples would create unbounded durable data and model-visible privacy questions before the product has a recording and consent policy.

**Define the protocol in Godot-specific terms.** Rejected because the preview layer must support multiple engines and game types; the project adapter owns how engine state becomes generic state, log, and performance messages.

## Consequences

- Browser play exposes structured current state, logs, and performance without weakening iframe isolation.
- Different games may opt in incrementally and may omit deterministic ticks or state hashes; the protocol does not require strict determinism.
- Message bounds and source checks prevent unrelated windows, malformed values, and sustained log traffic from becoming trusted or unbounded panel state.
- Unsaved samples disappear on rebuild, navigation, or process exit and do not prove a release criterion. Explicit player feedback and a bounded model-readable summary use the separate project-evidence capability; complete recordings and video remain deferred.
