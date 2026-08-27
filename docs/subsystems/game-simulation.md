# Game simulation

English | [中文](game-simulation.zh.md)

The game simulation subsystem is an engine-neutral execution library for game-owned rule adapters. It standardizes command ordering, optional fixed ticks, seeded randomness, checkpoints, replay comparisons, state hashes, and automated scenarios without standardizing gameplay state or engine presentation. The package-level consumer contract is in [`@deepseek-ai/dsh-game-simulation`](../../packages/game/game-simulation/README.md); the architectural rationale is recorded in the [game-specific rule-adapter decision](../../.agents/notes/implemented/architecture/2026-08-27-game-specific-simulation-rule-adapters.md).

## Ownership

`SimulationRules<State, Command, Event>` is the game boundary. A game supplies its state representation, closed command and event unions, transition logic, optional fixed-tick transition, and complete `SimulationJson` snapshot and restore functions. Combat, AI, characters, levels, scoring, victory rules, assets, scenes, animation, UI, and audio never enter the generic package.

`GameSimulation` owns one live state, seed, xoroshiro128+ generator, completed tick, action sequence, and recording. It invokes the adapter synchronously and retains detached JSON copies of commands, events, checkpoints, and completed steps. The library registers no Cordis service or events; a game runtime, plugin, test, or engine adapter creates instances directly.

## Action sequence

A command applies at the current completed tick and receives the next action sequence. It cannot advance fixed time. An adapter that declares both a positive `tickRate` and `tick()` may advance one or more ticks; each tick is a separate recorded action, increments the tick before transition evaluation, and receives the next sequence. A command-only adapter omits both fixed-tick members.

Every transition returns a complete next state and an ordered event list. These events form the game-domain protocol for tests and adapters; they are not Harness `SessionEventMap` members and do not become model-visible or durable unless a separate consumer deliberately records them.

## Portable state and replay

A checkpoint carries version 1, adapter id and determinism claim, signed 32-bit seed, tick, sequence, generator state, portable game state, and state hash. Restore checks the envelope and hash before the adapter reconstructs runtime state. A recording starts with one checkpoint and appends each action with its expected tick, sequence, events, and resulting hash.

Replay executes the recorded actions through the same adapter and stops at the first event, tick, sequence, or hash difference. `strict` and `seeded` adapters produce `verified` after a complete match; `unmanaged` produces `unmanaged-match` because engine or external inputs may remain outside the recording. This distinction lets a game adopt snapshots and regression traces without promising strict determinism.

The state hash is SHA-256 of canonical JSON: object keys use default UTF-16 sorting, array order is significant, non-finite numbers are rejected, and negative zero becomes zero. Tick, sequence, seed, and generator state remain separate checkpoint fields so a caller can distinguish equal game state reached through different execution histories.

## Input validation

The generic API trusts typed same-process commands, events, and adapter snapshots. A game adapter or its owning consumer validates untrusted JSON at file, worker, browser-message, engine, or wire input. The toolkit validates only its own seeds, counts, adapter metadata, checkpoint metadata, random state, and hash consistency. Record persistence, retention, migration, and authorization belong to the consumer that selects a storage or transport.
