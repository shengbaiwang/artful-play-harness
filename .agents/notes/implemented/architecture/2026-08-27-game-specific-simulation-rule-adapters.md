# Agent Note: Game-specific simulation rule adapters

Status: implemented

English | [中文](2026-08-27-game-specific-simulation-rule-adapters.zh.md)

## Problem

A reusable game-development Harness needs common mechanics for commands, ticks, seeded randomness, rollback, replay, state comparison, and automated scenarios. Putting combat, characters, AI, levels, or victory rules into that common layer would couple unrelated games, while requiring every project to be strictly deterministic would exclude engine-driven and externally integrated games. The shared mechanism also needs to remain usable outside one Cordis composition and one engine.

## Decision

The published `@deepseek-ai/dsh-game-simulation` package is an engine-neutral TypeScript library. A game implements `SimulationRules<State, Command, Event>` with its own state and closed protocols, transitions, optional fixed-tick function, and portable snapshot/restore projection. The library owns action sequencing, a per-runtime seeded xoroshiro128+ stream from maintained `pure-rand`, checkpoint envelopes, canonical SHA-256 state hashes, replay comparison, and compact scenario execution.

The package is not a Cordis capability seam. A simulation instance belongs to one game runtime and no independent provider registry, deployment selection, or shared plugin lifecycle exists. A Cordis plugin may consume the library, but does not route game rules through a generic service solely to satisfy package symmetry.

Games declare `strict`, `seeded`, or `unmanaged` replay behavior. The first two receive `verified` after every recorded event list and state hash matches. An unmanaged adapter may still use checkpoints and detect an observed divergence, but a matching replay reports `unmanaged-match`; the library never upgrades that observation into a determinism guarantee.

State hashes cover only the portable game-state projection. Checkpoints separately carry adapter identity, determinism, seed, completed tick and sequence, generator state, and state hash, allowing rollback to resume the random stream and letting equal state reached through different histories remain distinguishable. Persistence and untrusted command decoding stay with the consumer that chooses a file, database, worker, browser, or engine transport.

The [Godot development composition](../feature/2026-08-26-godot-game-design-prototype.md) remains an adapter and evidence example rather than a runtime dependency. Its project can translate player input into game-owned commands and project state into the engine and the [opaque preview protocol](../feature/2026-08-27-opaque-game-preview-telemetry.md). A GDScript or browser implementation may follow the documented portable protocol and hash procedure without moving its gameplay into the TypeScript package.

## Alternatives considered

**Define one universal game state and gameplay framework.** Rejected because an action roguelike, card game, puzzle, and simulation do not share useful combat, character, AI, level, or victory state. Requiring them to populate one union would make the common layer an accumulating product-specific framework.

**Expose a Cordis simulation Service Definition, provider, and Consumer immediately.** Rejected because the current ownership is one in-process runtime and one game adapter. A service would add lifecycle and routing abstractions without a second provider or consumer role that evolves independently. A future remote or multi-engine runtime can introduce a complete capability seam when that relationship exists.

**Require strict fixed-tick determinism from every game.** Rejected because fixed ticks and reproducible randomness are optional tools, not eligibility rules. Engine physics, network play, procedural tools, and external integrations may remain unmanaged while still benefiting from commands, snapshots, hashes, and observed replay comparisons.

**Implement a project-owned pseudo-random generator.** Rejected because `pure-rand` supplies the needed stable seed and restorable generator state while deleting an owned algorithm and its conformance tests. The checkpoint records the generator state explicitly instead of depending on hidden mutable process state.

## Consequences

- Independent seeded command-only and strict fixed-tick rule adapters exercise the same runtime in package tests, demonstrating reuse without sharing gameplay types.
- Checkpoint restore resumes game state and the next random value; replay rejects altered events, ticks, sequences, hashes, and incompatible envelopes. The package source remains under the repository's per-file 100% coverage requirement.
- A game can adopt only the mechanics it needs. Omitting `tickRate` and `tick` creates a command-only runtime, while `unmanaged` preserves an honest weaker replay claim.
- Recording persistence, retention, migrations, authorization, and untrusted game-protocol parsing remain unfinished consumer capabilities rather than implicit behavior in the execution library.
- The Node bundle uses `node:crypto`; Godot and browser adapters share the JSON protocol and SHA-256 procedure rather than importing this bundle directly.
