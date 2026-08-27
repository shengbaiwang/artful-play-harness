# Agent Note: Explicit browser capture evidence

Status: implemented

English | [中文](2026-08-27-explicit-browser-capture-evidence.zh.md)

## Problem

The Game panel retained player judgments and bounded telemetry but could not persist what the player actually saw. Giving the opaque game iframe direct same-origin upload authority would weaken its sandbox, while automatic screen capture would bypass browser consent and could collect unrelated sensitive content.

## Decision

The trusted Game Client starts every screenshot or recording with `getDisplayMedia`. The browser surface chooser is the authorization step. Region Capture narrows an authorized tab to the Game stage when available; rejection or absence retains the selected tab, window, or screen. The Client records PNG screenshots or visual-only WebM, enforces Host-advertised byte and duration limits, and cancels or ignores stale capture continuations across rebuild and disposal.

The Godot preview Host exposes a same-origin binary capture route. It binds metadata to an active immutable preview generation, validates dimensions, duration, complete-body limits, and PNG or WebM signatures, then writes immutable media plus a validated version-1 sidecar inside a canonical project-relative directory. Serialized writes make `latest.json` order match accepted saves. Partial pairs are removed, while complete immutable pairs survive a latest-pointer failure.

`playtest-evidence` owns the engine-neutral sidecar types and complete validation. `game_capture_read` revalidates a sidecar, verifies the referenced regular media file and reported size, and returns a logged model-visible path. Screenshot pixels reach the model only through a separately composed image-capable `read_image` call.

## Alternatives considered

**Read or instrument the iframe framebuffer directly.** The iframe is deliberately opaque and must not receive same-origin privileges merely to simplify capture.

**Capture automatically after every build or input.** Screen capture can include other applications or tabs, so each session requires explicit browser authorization and visible controls.

**Store binary media inside Session events or tool results.** Project files preserve large evidence without inflating every Session log; logged sidecar reads and image-tool results reconstruct exactly what reaches the model.

**Require Region Capture.** Browser support and valid user-selected surfaces vary. Retaining the explicitly selected full surface preserves authority and availability while the UI warns about sensitive content.

## Consequences

The reusable preview layer now records visual evidence without weakening iframe isolation or assuming strict deterministic simulation. Captures are bound to a preview generation and survive as project artifacts that humans, vision tools, and QA roles can inspect. Players must choose the correct surface, WebM availability remains browser-dependent, visual recordings omit audio and inputs, and a valid sidecar proves file integrity facts rather than visual correctness.
