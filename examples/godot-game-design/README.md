# Godot game-development platform

English | [中文](README.zh.md)

> [!WARNING]
> This source-only technical preview is not included in the published DSH profiles. Its package interfaces, configuration, and project evidence formats may change before a stable release.

This example separates a reusable AI game-development platform from the Godot project it operates on. The platform can serve multiple games concurrently, but each active game runs in its own DSH process and Godot editor. The processes reuse the same platform overlay without sharing project files, MCP connections, or live Session state.

Five independent evidence producers remain part of every project run:

1. `game-design.json` states player intent, references, budget, and acceptance checks.
2. `game_design_validate` rejects incomplete or internally inconsistent design records.
3. Godot runs the game and its deterministic playtests.
4. The Game panel saves explicit player judgments with current bounded browser telemetry and captures user-authorized PNG or WebM evidence.
5. Logged evidence readers verify saved records and media before the fixed DeepSeek vision subagent reviews screenshots against named visual checks.

## Platform and project ownership

The platform layer owns reusable behavior; a game repository owns all game-specific state.

| Layer | Owns | Must not own |
|---|---|---|
| Platform | [`cordis.yml`](cordis.yml), the versioned design validator, durable game-team bootstrap, feedback router and evidence readers, Game Client, Godot preview Host adapter, Kimi main-Agent configuration, DeepSeek vision review, Godot MCP transport defaults, and cross-project tests | A game title, scenes, scripts, assets, balance values, screenshot evidence, or a fixed project path |
| Game project | `game-design.json`, `project.godot`, scenes, scripts, assets, playtests, `.mcp.json`, and saved acceptance evidence | Copies of the shared Agent, validator, or MCP composition |

The game project root is the runtime identity. DSH starts there, `game_design_validate` resolves paths there, the Godot MCP subprocess receives that directory as its working directory and `GODOT_MCP_PROJECT_PATH`, and persisted Sessions record that directory. The included [`prototype`](prototype) is one sample project, not a directory required by the platform.

A project can use this minimal layout and evolve independently in another repository:

```text
game-alpha/
  game-design.json
  project.godot
  scenes/
  scripts/
  assets/
  tests/
  evidence/
```

## Automatic Agent Team bootstrap

For a raw idea, an authorized Team Lead first calls `game_idea_start`. The tool creates or resumes one designer-owned intake task; the designer must author `game-design.json`, pass `game_design_validate`, complete the task, and notify the Lead. The Lead can then call `game_team_start`, which reuses the designer and creates or resumes the gameplay engineer, art director, QA playtester, release integrator, and five shared tasks with this dependency graph:

```text
design and acceptance
  +-> simulation and gameplay implementation --+
  +-> art and presentation integration --------+-> automated and browser playtest
                                                     +-> feedback correction and delivery
```

The design task is assigned immediately. Later tasks remain blocked until their dependencies complete; each teammate reads the shared task state and claims work only when ready. Repeating the call reuses matching role names and task subjects, recreates missing suffixes, and wakes inactive unfinished roles. A conflicting or durably failed reserved role stops before new tasks are created. Team members share the project checkout and ordinary Harness filesystem, permission, build, version, and review policies; the task write scopes are coordination hints, not security locks.

## Harness frontend

The overlay adds an opt-in `Game` tab beside the standard `Chat` and `Trajectory` tabs. On first entry, Harness runs a headless Web export of the current project, publishes the resulting `.html`, `.wasm`, `.pck`, JavaScript, and assets, then loads that real build in an opaque-origin iframe. The toolbar names the fixed Host project, exposes its absolute path as hover text, and marks the bundled example explicitly. **Rebuild current project** repeats the export and refreshes the iframe only after the new generation succeeds, so an existing game remains playable during compilation or after a failed replacement.

The sample's `main.gd` also posts the Client's versioned preview-telemetry protocol through `JavaScriptBridge`: state snapshots with a simple state hash, gameplay logs, and periodic FPS/frame-time samples appear below the iframe. This instrumentation is game-project code; another engine or game may emit the same generic messages without adopting Pulse Forge state or strict deterministic ticks. The Client validates and bounds every message and clears it after a successful rebuild.

After a play session, select its outcome, add optional feedback, and choose **Save this playtest**. The Host writes an immutable record and updates `evidence/playtests/latest.json` inside the game project. Chat remains the natural-language development entry and reaches the filesystem, Godot MCP, `game_idea_start`, the design validator, `game_team_start`, `game_playtest_read`, and visual-review tools. Ask the Agent to read the latest record before fixing observed behavior. A saved browser observation is evidence from one session, not acceptance; rerun the independent deterministic and visual checks before accepting a change.

Choose **Take screenshot** or **Start recording** to open the browser's display-surface chooser. The selected tab, window, or screen may include sensitive information; Region Capture narrows a supported selected tab to the Game stage. The Host persists immutable PNG or WebM media plus a sidecar under `evidence/captures`, and `game_capture_read` verifies the pair before a screenshot path is passed to `read_image` or visual review.

After `game_playtest_read` reports `fail` or `mixed`, the Lead calls `game_feedback_route`. The evidence ID creates one de-duplicated gameplay correction and one dependent QA re-test. The gameplay engineer wakes immediately; when the correction completes, repeating the route assigns and wakes QA. The re-test must save a new playtest and the required capture evidence before release integration proceeds.

After design, gameplay, art, and QA tasks complete, the Lead or release integrator calls `game_release_prepare` with the built files, current evidence, and a rollback ref plus instructions. The tool writes an immutable `game-release-<version>.json` inventory with file versions and sizes. An identical retry resumes the same record; changed inputs cannot overwrite that version.

## Prerequisites

- Godot 4.2 or newer with the matching export templates installed.
- A Web preset named `Web` in `export_presets.cfg`. The included prototype supplies a single-threaded preset suitable for the Harness iframe.
- Node.js 22 or newer and a DeepSeek Harness checkout with `pnpm install` completed.
- `MOONSHOT_API_KEY` and `DEEPSEEK_API_KEY` available through the normal DSH credential sources.
- Godot MCP Toolkit 1.0.0 installed from Godot AssetLib or its GitHub release and enabled at **Project Settings → Plugins** in each game project.
- The pinned bridge installed once: `npm install -g @npgamedev/godot-mcp-server@1.0.0`.

The toolkit and bridge are an independent MIT-licensed community project, not an official Godot component. The editor plugin owns Godot-side WebSocket access; the npm bridge exposes its tools over stdio MCP. DSH loads only the generic MCP client and does not vendor either component.

The main Agent uses the installed pi-ai `moonshotai` catalog and defaults to its exact `kimi-k3` entry. Set `DSH_KIMI_MODEL` only when the selected Moonshot-compatible deployment uses another catalog id.

## One-click macOS launcher

Double-click [`start.command`](start.command), or run `open examples/godot-game-design/start.command` from the repository root. Without `DSH_GAME_PROJECT`, the launcher opens a native macOS dialog that can continue the last project, choose another folder, or open the bundled example. It validates `project.godot` and the named `Web` export preset before boot, records the accepted path as `$DSH_HOME/game-launcher/last-project` (under `~/.dsh` by default), installs missing workspace dependencies, builds a missing Web dist, starts Harness on the first available port at or above `3080`, and opens the browser after the Web composition is ready. The Terminal window owns the server; press Control-C there to stop it.

Set `DSH_GAME_PROJECT` to bypass the chooser with an absolute Godot project root; an accepted explicit path also becomes the recent project. Set `DSH_WEB_PORT` to select the first port to try. Set `DSH_GODOT_COMMAND` when Godot is not available as `godot`; on macOS the example otherwise uses `/Applications/Godot.app/Contents/MacOS/Godot`. Set `DSH_NO_OPEN=1` only when the browser must remain closed:

```sh
DSH_GAME_PROJECT="/absolute/path/to/game-alpha" DSH_WEB_PORT=3081 ./examples/godot-game-design/start.command
```

## Run one project

Install the DSH checkout dependencies once, open the game project in Godot, then start the source CLI from that same project root. Use absolute paths because changing the process working directory is what establishes project isolation, and the experimental validator is not part of the published CLI dependency set:

```sh
export DSH_REPO="/absolute/path/to/deepseek-harness"
export DSH_PLATFORM_PATCH="$DSH_REPO/examples/godot-game-design/cordis.yml"
export TSX_TSCONFIG_PATH="$DSH_REPO/tsconfig.json"
cd "/absolute/path/to/game-alpha"
node --import "$DSH_REPO/node_modules/tsx/dist/esm/index.mjs" "$DSH_REPO/apps/cli/src/bin.ts" web --patch "$DSH_PLATFORM_PATCH" --port 3080 --no-open
```

For the included sample, set the final `cd` path to `$DSH_REPO/examples/godot-game-design/prototype`. Do not set a separate project-path variable: the process working directory is deliberately the single project root.

The MCP server starts with `GODOT_MCP_READ_ONLY=1`, hiding mutating engine tools. This is the learning phase: ask the Agent to discover the Godot tools, inspect the open scene, run the project, collect diagnostics, execute the playtest, and capture the named screenshots.

After one complete read-only cycle succeeds, opt into editor mutation for one supervised project process:

```sh
export DSH_GODOT_MCP_READ_ONLY=0
node --import "$DSH_REPO/node_modules/tsx/dist/esm/index.mjs" "$DSH_REPO/apps/cli/src/bin.ts" web --patch "$DSH_PLATFORM_PATCH" --port 3080 --no-open
```

Review the project diff and rerun every check after MCP mutation. This switch governs only the community MCP server; DSH filesystem and approval policies still apply independently.

## Run multiple projects concurrently

Launch one cell per active game. A cell contains one project root, one Godot editor, one DSH process, and distinct Web, editor, runtime, and GDScript LSP ports. The processes may share the normal DSH home: Session persistence still separates their records by project working directory.

| Process cell | Project root | DSH Web | Editor MCP | Runtime MCP | GDScript LSP |
|---|---|---:|---:|---:|---:|
| Alpha | `/games/game-alpha` | 3080 | 6550 | 6560 | 6005 |
| Beta | `/games/game-beta` | 3081 | 6551 | 6561 | 6006 |

For each cell, export its three `GODOT_MCP_*_PORT` values before starting both the matching Godot editor and DSH process. Start Godot with the matching `--lsp-port`; then run the preceding DSH command with that cell's Web port and project root. The toolkit's project registry can discover editor and runtime ports, but explicit unique values make concurrent setup and diagnosis unambiguous.

Do not open a second game project inside an existing DSH Host and expect its MCP tools to retarget. MCP connection lifetime and tool discovery belong to the loaded plugin instance, so a different project requires a different process cell. A second checkout or repository is sufficient; the platform overlay remains unchanged.

## Suggested first task

```text
Read game-design.json and run game_design_validate. Read the latest browser record with game_playtest_read and the latest capture sidecar with game_capture_read when they exist. Route fail or mixed feedback with game_feedback_route after the Team is started. Use the Godot MCP tools to inspect and run the open project without changing it. Execute every deterministic scenario named by the design, inspect each required screenshot with read_image, then call review_game_visuals with the matching expected result. Report a pass/fail table and do not call the game accepted unless every required check has external evidence.
```

## Acceptance standard

| Gate | Pass condition | Evidence owner |
|---|---|---|
| Design | `game_design_validate.valid` is true with zero errors | DSH validator |
| Script | Godot parses the project without script errors | Godot editor/MCP diagnostics |
| Behavior | Every deterministic playtest exits successfully and prints its expected marker | Godot process |
| Runtime | Every named state transition and rejection scenario matches the design | MCP-driven playtest |
| Browser | Saved player outcome, state, logs, and performance match the exercised preview generation | Game panel and `game_playtest_read` |
| Visual | Every specified screenshot pair validates, is inspected, is unclipped, and exposes its required states and controls | `game_capture_read`, `read_image`, and DeepSeek vision review |
| Scope | Milestone work remains within the design's declared budget | Human owner |

Run the sample's deterministic behavior check directly when a Godot executable is on `PATH`:

```sh
godot --headless --path "$DSH_REPO/examples/godot-game-design/prototype" --script res://tests/playtest.gd
```

Document validity is necessary but insufficient. A release candidate requires all seven gates; a model statement without the named external evidence is not a pass.

## Learning the plugin well

Use a staged capability ladder:

1. **Discovery:** inspect `discover_tools`, group names, tool descriptions, and editor connection status.
2. **Observation:** query the scene tree, scripts, diagnostics, runtime state, and screenshots in read-only mode.
3. **Reproduction:** repeat the same playtest twice and compare counters, diagnostics, and screenshot paths.
4. **Mutation:** enable writes for one small scene or script change with a stated expected result.
5. **Recovery:** deliberately make a reversible bad change, confirm diagnostics find it, then restore and rerun the checks.

Graduate a tool group only after its call arguments, visible editor effect, failure message, and recovery path are understood. Keep a short playbook of successful calls and recurring failures; do not copy the MCP server's entire schema into prompts because DSH already discovers it from the server.

## Known limitations

- One DSH Host cannot dynamically retarget its loaded Godot MCP connection between projects; parallel projects require separate process cells.
- The validator remains an experimental private package, so this overlay launches from a source checkout instead of the published CLI alone.
- Concurrent Godot editors require distinct Web, editor, runtime, and GDScript LSP ports.
- No Godot binary, export template, or editor plugin is bundled. Game reports executable, template, export, and output-validation failures in the preview panel.
- The included Web preset is single-threaded because a threaded Godot export requires cross-origin isolation on the top-level Harness page.
- `deepseek-v4-flash-vision-exp` and K3 availability depend on the configured account or gateway.
- The sample UI uses built-in controls and placeholder styling; production art, audio, input remapping, platform-specific packaging/signing/distribution, record aggregation, multi-concept design review, subsystem-aware failure routing, and related-failure clustering are outside this slice.
