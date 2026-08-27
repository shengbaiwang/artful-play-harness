# Agent Note: Isolated Godot Web preview

Status: implemented

English | [中文](2026-08-26-isolated-game-preview-console.zh.md)

## Problem

The [Godot game-development composition](2026-08-26-godot-game-design-prototype.md) gives an Agent project tools and external evidence checks, but a browser-only canvas fixture cannot provide truthful playable feedback about the current Godot scene and scripts. Opening the editor for every check also separates play from the Harness development conversation. A real engine export must remain unable to read Harness application state or use Harness endpoint authority, and browser requests must not select an arbitrary Host filesystem path.

## Decision

Use three independently owned layers: the Godot project remains the deterministic game kernel, `@deepseek-ai/dsh-game-preview-godot` controls Host Web builds and static publication, and the browser-only `@deepseek-ai/dsh-client-ui-game-design` package provides the isolated playable Game view beside Chat and Trajectory. Both packages are opt-in and do not change ordinary Web profiles or model requests.

The Host binds one plugin instance to `process.cwd()`. Opening Game sends a same-origin `POST` to start a headless Godot export for that fixed project root. Every build response returns the final path segment, absolute Host path, and a deployment-owned bundled-example marker; the toolbar presents this identity, while the browser still cannot select or alter it. Configuration selects the Godot command, named preset, debug or release mode, example marker, timeout, termination grace, captured-output limit, and retained generation count. The subprocess capability resolves and starts the executable with credential-scrubbed environment handling and process-tree termination. Concurrent build requests join the active export, and plugin disposal aborts and joins it before deleting temporary output.

Each successful export becomes an immutable temporary generation. Publication requires `index.html`, a `.wasm` file, and a `.pck` file; only ordinary files discovered after process success enter the route table. At least two generations remain published, allowing the iframe to continue using the previous build while a replacement is created. A failed rebuild leaves the active preview unchanged and reports bounded diagnostics. The browser cannot submit a project path, and the build endpoint rejects non-`POST` and non-same-origin requests.

The Game view automatically builds on first mount and loads the returned generation URL in `sandbox="allow-scripts allow-pointer-lock"` without `allow-same-origin`. The iframe may execute the Godot runtime but cannot read the Harness DOM or use the Harness origin. Rebuild repeats the Host export and swaps the iframe only after success. The served resources declare explicit MIME types, including `application/wasm`, and use no-store headers. The included preset disables Web thread support because top-level cross-origin isolation is not part of this slice. The separate [opaque preview-telemetry decision](2026-08-27-opaque-game-preview-telemetry.md) lets the iframe report bounded state, logs, and performance without receiving Harness authority.

Browser CI uses an executable exporter fixture at the subprocess seam. It emits an interactive HTML document and the required JavaScript, Wasm, and pack resources, proving automatic build, static serving, opaque iframe loading, user interaction, and generation replacement through the assembled application. Independent tests run the actual Godot deterministic playtest and exercise failure, timeout, coalescing, cleanup, symlink, and route behavior. The fixture never replaces the Godot kernel as product state.

The example retains its macOS `start.command` source wrapper. Without `DSH_GAME_PROJECT`, a native dialog can continue the last project, choose another directory, or open the bundled example; an accepted root must contain `project.godot` and the named `Web` preset, and becomes the `$DSH_HOME/game-launcher/last-project` symlink. An explicit `DSH_GAME_PROJECT` bypasses the dialog and updates the same recent-project link. The wrapper installs missing workspace dependencies through pnpm, builds a missing Web dist, applies the game-development overlay, selects the first available port at or above the requested value, and leaves the Terminal process as the server owner. `DSH_WEB_PORT` and `DSH_GODOT_COMMAND` select the initial Web port and executable. The wrapper installs no PATH entry and owns no checkout, upgrade, or rollback state, preserving the [source-run decision](../simplification/2026-08-10-source-run-without-managed-installer.md).

## Alternatives considered

**Keep the deterministic browser canvas as the Game runtime.** Rejected because it duplicates engine behavior and can look healthy while the actual Godot project fails to parse, export, or run.

**Require the Godot editor for every playable check.** Rejected because it prevents an integrated browser feedback loop and does not provide Harness-controlled rebuild state or diagnostics.

**Give a Godot export same-origin access.** Rejected because experimental game code could read Harness application state and invoke same-origin endpoints. Pointer lock and scripts are sufficient for the playable preview.

**Let the browser choose a project path or export command.** Rejected because browser input must not widen Host filesystem or subprocess authority. A process cell already establishes one authoritative game root and deployment-owned command.

**Replace the conversation column with a game-specific application.** Rejected because game development still needs Chat, Session navigation, trajectory, approvals, and tool rendering. A view entry composes with those surfaces.

## Consequences

- Game displays the current Godot Web build rather than a browser simulation, and Rebuild has actual compile-and-refresh semantics.
- Browser play, Harness build control, and deterministic engine behavior can evolve independently without duplicating project state.
- Missing executables, presets, export templates, malformed output, timeouts, and process failures appear in the Game view while a previously published generation remains playable.
- Preview generations are temporary process-owned artifacts, not release packages, Session evidence, or proof that deterministic and visual acceptance checks passed.
- Threaded Web exports remain unsupported until the top-level Harness application deliberately adopts the required cross-origin isolation policy.
- Each concurrently active game still requires its own process cell because the working directory, build controller, MCP connection, and Session state share that cell identity.
