# Godot preview Host adapter

English | [中文](README.zh.md)

`@deepseek-ai/dsh-game-preview-godot` exports the Godot project in the Host process working directory, serves successful Web generations, and persists explicit browser playtest and capture evidence. It is the engine adapter for the browser-only [`dsh-client-ui-game-design`](../../client/ui-game-design/README.md) surface; loading either package alone is incomplete.

## Preview lifecycle

`POST /game-preview/build` starts or joins one Godot headless export. The command uses the fixed process working directory, configured Web preset and debug or release mode, and a Host-owned temporary output directory. Every build response identifies that project by its final path segment, absolute Host path, and configured bundled-example marker so the operator can verify what the Game view controls; the browser cannot alter those values. A successful export receives an immutable `/game-preview/assets/<generation>/index.html` URL. At least two generations are retained so a playable build remains available while its replacement exports. Disposal aborts and joins an active export, waits for queued evidence writes, then removes generated previews.

Only ordinary files discovered after a successful export are served. Symlinks, unknown generations, malformed URL encoding, directory requests, and traversal attempts are absent. Resource responses use explicit MIME types and no-store headers. Build, playtest, and capture endpoints require same-origin `POST` requests; generated resources remain readable by the opaque-origin game iframe.

## Playtest persistence

`POST /game-preview/evidence` accepts one bounded version-1 [`PlaytestEvidenceDraft`](../playtest-evidence/README.md) as `application/json`. The referenced preview generation must still be active. The Host assigns a UUID, creation time, `godot-web` adapter id, and generation, then serializes writes so concurrent saves cannot replace `latest.json` out of order.

Each accepted save writes an immutable `<createdAt>-<id>.json` and atomically replaces `latest.json` under `evidenceDirectory`, which defaults to `evidence/playtests`. The configured directory must be project-relative, must not contain empty, current, or parent segments, and is canonicalized after creation; a symlink that escapes the project root fails the save. A failure after the immutable record is written can leave that record without updating `latest.json`; callers receive `SAVE_FAILED` and may inspect the directory before retrying.

## Browser capture persistence

`POST /game-preview/capture` accepts one complete PNG screenshot or WebM recording only after the Client obtains explicit browser screen-share authorization. Headers carry the active immutable preview URL, media kind, dimensions, and video duration. The Host validates the metadata, active generation, configured byte and duration limits, and PNG or WebM signature before assigning identity and writing project files.

Each accepted capture writes immutable media plus a version-1 JSON sidecar and atomically replaces `latest.json` under `captureDirectory`, which defaults to `evidence/captures`. Media and sidecar writes are serialized. A failure before the sidecar completes removes partial files; a failure that only prevents the latest pointer preserves the complete immutable pair for inspection. The canonical-directory checks used for playtest evidence also prevent capture symlink escapes.

## Config

`command`, `preset`, and `exportMode` select Godot and its Web export. `bundledExample` marks a deployment-owned demonstration project in build responses and defaults to false. `timeoutMs`, `graceMs`, and `maxOutputBytes` bound process execution and diagnostics. `maxBuilds` controls retained successful generations and must be at least two. `evidenceDirectory` and `captureDirectory` select project-relative record directories. `maxEvidenceBytes`, `maxScreenshotBytes`, `maxRecordingBytes`, and `maxRecordingDurationMs` bound complete requests. Misconfiguration fails during plugin load.

## Model Experience

None, as this adapter adds no prompt section, tool schema, or Session event; separately composed logged consumers such as `game_playtest_read` and `game_capture_read` own model-visible reads.

#### KV Cache effect

None; the adapter does not change model context.

## Known Limitations and Deferred Work

- Generated Web builds are temporary previews, not release artifacts.
- Readiness means the exported document loaded; later engine startup failures remain game or browser diagnostics.
- Screen capture depends on the browser's explicit display-surface chooser. Region Capture narrows to the Game stage only when supported; otherwise the selected tab, window, or screen is retained.
- Recordings use browser-provided WebM encoders and contain visual output only; input events and audio are not captured.
- One Host instance is fixed to one process working-directory project; another active project needs another process cell.
- Threaded Godot Web exports require cross-origin isolation on the top-level Harness page.
