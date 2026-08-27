# Game simulation toolkit

English | [中文](README.zh.md)

`@deepseek-ai/dsh-game-simulation` runs game-specific state machines without defining gameplay. It supplies ordered commands, optional fixed ticks, a restorable seeded random stream, portable checkpoints, verified replay, canonical state hashes, and compact automated scenarios. It is a direct library, not a Cordis service: one instance belongs to one game runtime and there is no provider registry or shared plugin lifecycle.

## Rule adapter

A `SimulationRules<State, Command, Event>` adapter owns the complete game domain. Its stable `id` and `determinism` claim enter every checkpoint and recording. `create` builds initial state, `command` handles the game's closed command union, and an optional `tickRate` plus `tick` pair enables fixed-step advancement. `snapshot` must project every value required for restore and hashing into `SimulationJson`; `restore` reconstructs the game-owned runtime state.

Commands and ticks return a complete next state plus ordered domain events. A command does not advance fixed time. A tick increments the completed tick before its transition receives `SimulationContext`, while both action kinds receive a monotonically increasing sequence number. Command-only games omit both fixed-tick members.

The adapter validates commands and snapshots at its own JSON, file, worker, or engine input. The toolkit trusts typed same-process calls, while rejecting invalid seeds, tick counts, adapter metadata, checkpoint envelopes, non-finite JSON numbers, and incompatible restores at the operations that own those values.

## Randomness and determinism

Each runtime owns a `pure-rand` xoroshiro128+ stream seeded by a signed 32-bit integer. Transitions obtain values only through `SimulationContext.random`; checkpoints store the generator state so a restored runtime consumes the same next value.

`strict` declares that the adapter uses no nondeterministic input. `seeded` declares that replay-relevant randomness comes from the supplied stream. `unmanaged` permits engine or external inputs that the toolkit cannot reproduce. Replay compares events and state hashes in every mode, but a matching unmanaged run reports `unmanaged-match` rather than claiming determinism.

## Checkpoints, hashes, and replay

`checkpoint()` returns versioned adapter identity, seed, completed tick and sequence, random-generator state, portable game state, and its hash. `GameSimulation.fromCheckpoint()` rejects mismatched identity, determinism, generator state, or state hash before calling the adapter's restore method. This is the rollback primitive; callers decide where and how checkpoints persist.

State hashes are lowercase SHA-256 over canonical JSON. Object keys use JavaScript's default UTF-16 sort order, arrays retain order, numbers must be finite, and negative zero normalizes to zero. The hash covers the game-state projection, while the checkpoint separately carries tick, sequence, seed, and generator state.

`recording()` retains the starting checkpoint followed by every command or tick, emitted event list, resulting tick, sequence, and state hash. `replaySimulation()` starts from that checkpoint and fails at the first changed event list, tick, sequence, or hash. `runSimulationScenario()` expands ordered commands and compact tick ranges through the same runtime, giving game packages one API for unit, property, balance, and regression tests.

## Known Limitations and Deferred Work

- **Persistence and untrusted decoding remain consumer-owned** — recordings are portable typed values, but this package has no file format parser, retention policy, database, or migration path; a persistence or wire consumer must validate game commands and outer JSON before replay.
- **The runtime is Node-based** — SHA-256 currently uses `node:crypto`; a browser or Godot adapter can implement the documented JSON protocol and hash procedure, but cannot import this bundle directly.
- **Determinism claims are declarations** — the toolkit detects observed replay divergence but cannot prove that a `strict` or `seeded` adapter never reads time, engine state, network data, or another random source.
