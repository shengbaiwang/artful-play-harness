# Playtest evidence format

English | [中文](README.zh.md)

`@deepseek-ai/dsh-playtest-evidence` defines engine-neutral, versioned playtest and browser-capture records shared by preview adapters and Harness consumers. It is a direct library with no Cordis service. These records capture observations, not release acceptance.

## Version 1

The browser-authored `PlaytestEvidenceDraft` contains the immutable preview URL, start and end timestamps, `pass`, `fail`, or `mixed` outcome, optional note, and telemetry summary. Telemetry has one shared sequence watermark, optional state and performance samples, and at most 50 strictly ordered logs. A state sample may include a tick and state hash and stores JSON bounded to eight levels, 2,000 values, 4,096 characters per string, and 32 KiB after UTF-8 encoding. Notes are capped at 16 KiB.

A trusted Host calls `createPlaytestEvidenceRecord` to add a UUID, creation time, adapter id, and adapter-owned generation. `parsePlaytestEvidenceDraft` validates and copies the untrusted browser value; `parsePlaytestEvidenceRecord` repeats complete validation at a durable or tool boundary. Both reject unknown fields and unsupported versions. The package exports TypeScript values rather than a storage policy: adapters choose filenames, atomicity, retention, and project isolation.

State snapshots and the note are copied before return. Callers may therefore retain a parsed value without sharing mutable browser-owned objects. Adapter ids and generations use bounded portable identifiers; `PlaytestEvidenceId` is branded so other cross-package ids cannot be substituted accidentally.

## Browser capture version 1

`GameCaptureEvidenceDraft` carries the immutable preview URL, `screenshot` or `video` kind, matching `image/png` or `video/webm` content type, positive bounded dimensions, and a positive duration for video only. A trusted Host adds a branded UUID, creation time, adapter id, generation, project-relative media path, and positive byte length. Screenshot paths end in `.png`; video paths end in `.webm`.

`parseGameCaptureEvidenceDraft` validates untrusted browser metadata before bytes are accepted. `createGameCaptureEvidenceRecord` revalidates Host metadata, and `parseGameCaptureEvidenceRecord` repeats complete sidecar validation at durable and tool boundaries. The record deliberately stores metadata rather than media bytes; adapters own signatures, byte limits, atomic persistence, and latest-pointer policy.

## Model Experience

None, as this package only defines and validates data while logged consumers own any model-visible read.

#### KV Cache effect

None; the library does not change model context.

## Known Limitations and Deferred Work

- Playtest version 1 stores a telemetry summary, not a complete command replay or frame trace.
- Capture version 1 describes a PNG or WebM file but does not authenticate its content; the persisting Host validates media signatures and readers verify the project file.
- The player's outcome is evidence from that play session, not a Harness-computed verdict.
- Clock trust and adapter generation semantics belong to the Host that creates the record.
- Retention, indexing, migration, and aggregation across records remain consumer-owned.
