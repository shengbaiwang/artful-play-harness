# @deepseek-ai/dsh-client-ui-game-design

English | [中文](README.zh.md)

Browser-only game preview and playtest-feedback surface. The package contributes an opt-in `Game` entry beside `Chat` and `Trajectory`. It requests builds and evidence saves from a separately composed engine Host adapter; the Godot implementation is [`@deepseek-ai/dsh-game-preview-godot`](../../game/game-preview-godot/README.md).

Opening Game requests a Web build and embeds its immutable URL in an iframe. The toolbar shows the Host-bound project name, exposes its absolute path as hover text, and distinguishes a configured bundled example. Rebuild current project keeps the current generation playable until its replacement succeeds and loads. Host failures retain the current preview and display their bounded diagnostics.

The iframe uses `sandbox="allow-scripts allow-pointer-lock"` without same-origin, form, popup, download, or storage privileges. It therefore runs as an opaque origin and cannot call the same-origin build, playtest, or capture endpoints with Harness authority.

## Preview telemetry

An instrumented game may post version-1 `dsh-game-preview` messages to its parent. Every state, log, or performance message carries one shared non-negative sequence. State includes bounded JSON plus optional tick and state hash; logs use `debug`, `info`, `warn`, or `error`; performance includes finite non-negative FPS, frame time, and optional memory bytes.

The Client accepts a message only when `MessageEvent.source` is the mounted iframe and every field passes validation. It deliberately does not trust `origin`, because the legitimate sandboxed game also has an opaque origin. State JSON is limited to eight levels, 2,000 values, 4,096 characters per string, and 32 KiB after UTF-8 encoding. The panel retains the latest state and performance sample and at most 50 logs, clearing them after a successful replacement build.

## Explicit playtest save

Once the current iframe loads, the player selects `pass`, `mixed`, or `fail`, may enter a note, and explicitly saves the playtest. The request contains the current generation URL, play interval, judgment, and latest accepted telemetry summary. The Client never uploads messages automatically. Rebuild invalidates a pending save result and resets the judgment, note, and telemetry for the new generation.

The panel reports the project-relative immutable evidence path returned by the Host. A save records only this player's observation; it does not mark the game or milestone accepted.

## Explicit visual evidence

Screenshot and recording controls call `getDisplayMedia`, so every capture begins with the browser's tab, window, or screen chooser. The UI warns the player that the selected surface may contain sensitive information. When Region Capture is available, the selected tab can be cropped to the Game stage; a browser that cannot crop retains exactly the surface the player authorized rather than reading the opaque iframe.

A screenshot encodes one PNG frame. A recording uses the first supported WebM encoder and stops on the player's button, browser share termination, byte limit, or duration limit. The Client applies the limits advertised by the successful build before upload, cancels active capture when the view is discarded, and ignores stale authorization, encoding, and save completions after rebuild or unmount. The Host response names the immutable media and sidecar paths.

The `/client` entry exports only `apply` and `inject`. Endpoint parsing, wire values, and UI state remain package-internal.

## Model Experience

None, as the Client adds no prompt section, tool schema, or Session event; a separate logged tool owns model-visible reads of persisted project records.

#### KV Cache effect

None; the Client does not change model context.

## Known Limitations and Deferred Work

- Preview telemetry is optional; a player can save a judgment without instrumentation.
- Capture retains visual frames only; it does not retain input histories or record audio.
- Region Capture and WebM codec availability vary by browser.
- Iframe load is not proof that engine startup or gameplay succeeded.
- Generated builds and persistence policy belong to the composed Host adapter.
