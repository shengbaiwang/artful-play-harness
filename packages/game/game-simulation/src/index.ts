/**
 * Engine-neutral simulation primitives for game-specific rule adapters.
 *
 * The toolkit owns execution mechanics: ordered commands, optional fixed ticks, seeded random
 * values, checkpoints, replay verification, canonical state hashes, and scenario execution. A game
 * owns its state, command and event unions, validation at durable or wire inputs, and all gameplay
 * decisions. The library is not a Cordis service because a simulation instance belongs to one game
 * runtime and has no cross-plugin registry or provider lifecycle.
 *
 * @module @deepseek-ai/dsh-game-simulation
 */

import { createHash } from 'node:crypto'
import { uniformInt } from 'pure-rand/distribution/uniformInt'
import {
  xoroshiro128plus,
  xoroshiro128plusFromState,
} from 'pure-rand/generator/xoroshiro128plus'
import type { RandomGenerator } from 'pure-rand/types/RandomGenerator'

/** JSON data accepted by commands, events, snapshots, and recordings. */
export type SimulationJson =
  | null
  | boolean
  | number
  | string
  | SimulationJson[]
  | { [key: string]: SimulationJson }

/**
 * Replay claim made by a game adapter.
 *
 * `strict` adapters use no nondeterministic inputs, `seeded` adapters obtain randomness from
 * {@link SimulationRandom}, and `unmanaged` adapters may read engine or external state. The toolkit
 * compares every replay in all modes, but a matching unmanaged replay is evidence from that run,
 * not a determinism guarantee.
 */
export type SimulationDeterminism = 'strict' | 'seeded' | 'unmanaged'

/** Seeded random operations available while a rule transition runs. */
export interface SimulationRandom {
  /** @returns a uniformly distributed number in the half-open interval `[0, 1)`. */
  float(): number
  /**
   * Generate an integer within inclusive bounds.
   * @param minimum - inclusive safe-integer lower bound.
   * @param maximum - inclusive safe-integer upper bound.
   * @returns a uniformly distributed integer between the bounds.
   */
  integer(minimum: number, maximum: number): number
}

/** Execution facts supplied to a game rule transition. */
export interface SimulationContext {
  /** Zero-based completed fixed-tick count, or the tick being evaluated inside `tick()`. */
  readonly tick: number
  /** One-based action sequence being evaluated. Initialization receives sequence zero. */
  readonly sequence: number
  /** Per-runtime seeded random stream. */
  readonly random: SimulationRandom
}

/** State and domain events returned by a command or fixed-tick transition. */
export interface SimulationTransition<State, Event extends SimulationJson> {
  /** Complete next game state. */
  readonly state: State
  /** Ordered domain events emitted by the transition. */
  readonly events: readonly Event[]
}

/** Game-owned adapter consumed by {@link GameSimulation}. */
export interface SimulationRules<
  State,
  Command extends SimulationJson,
  Event extends SimulationJson,
> {
  /** Stable identifier stored in checkpoints and recordings. */
  readonly id: string
  /** Replay claim made by this adapter. */
  readonly determinism: SimulationDeterminism
  /** Positive fixed-tick frequency; omit together with `tick` for command-only games. */
  readonly tickRate?: number
  /**
   * Create the initial game state.
   * @param context - initialization context at tick and sequence zero.
   * @returns initial game state.
   */
  create(context: SimulationContext): State
  /**
   * Apply one validated game command.
   * @param state - current game state.
   * @param command - game-specific command.
   * @param context - current tick and next action sequence.
   * @returns next state and ordered domain events.
   */
  command(state: State, command: Command, context: SimulationContext): SimulationTransition<State, Event>
  /**
   * Advance one fixed tick. Required exactly when `tickRate` is present.
   * @param state - current game state.
   * @param context - tick being evaluated and next action sequence.
   * @returns next state and ordered domain events.
   */
  tick?(state: State, context: SimulationContext): SimulationTransition<State, Event>
  /**
   * Project state into portable JSON.
   * @param state - game-owned runtime state.
   * @returns complete portable state required for restore and hashing.
   */
  snapshot(state: State): SimulationJson
  /**
   * Restore game-owned runtime state from its snapshot projection.
   * @param snapshot - a snapshot previously returned by this adapter.
   * @returns restored game state.
   */
  restore(snapshot: SimulationJson): State
}

/** Complete portable rollback point for one simulation runtime. */
export interface SimulationCheckpoint {
  readonly version: 1
  readonly rulesId: string
  readonly determinism: SimulationDeterminism
  readonly seed: number
  readonly tick: number
  readonly sequence: number
  readonly randomState: readonly number[]
  readonly state: SimulationJson
  readonly stateHash: string
}

/** An action accepted by scenario execution and stored in replay recordings. */
export type SimulationAction<Command extends SimulationJson> =
  | { readonly kind: 'command'; readonly command: Command }
  | { readonly kind: 'tick' }

/** One completed action with its observable result. */
export interface SimulationStep<Command extends SimulationJson, Event extends SimulationJson> {
  readonly sequence: number
  readonly tick: number
  readonly action: SimulationAction<Command>
  readonly events: readonly Event[]
  readonly stateHash: string
}

/** Portable input and expected results required to reproduce one simulation. */
export interface SimulationRecording<Command extends SimulationJson, Event extends SimulationJson> {
  readonly version: 1
  readonly rulesId: string
  readonly determinism: SimulationDeterminism
  readonly initial: SimulationCheckpoint
  readonly steps: readonly SimulationStep<Command, Event>[]
}

/** Result of a replay whose every event list and state hash matched the recording. */
export interface SimulationReplayResult<
  State,
  Command extends SimulationJson,
  Event extends SimulationJson,
> {
  /** Deterministic adapters are verified; unmanaged adapters only report an observed match. */
  readonly status: 'verified' | 'unmanaged-match'
  /** Number of compared steps. */
  readonly comparedSteps: number
  /** Runtime at the final replayed state. */
  readonly simulation: GameSimulation<State, Command, Event>
}

/** One scenario input, including compact multi-tick advancement. */
export type SimulationScenarioInput<Command extends SimulationJson> =
  | { readonly kind: 'command'; readonly command: Command }
  | { readonly kind: 'ticks'; readonly count: number }

/** Thrown when replay output differs from its recording. */
export class SimulationReplayMismatch extends Error {
  /** One-based sequence that did not match. */
  readonly sequence: number

  /**
   * @param sequence - one-based action sequence that did not match.
   * @param reason - exact event or state comparison that failed.
   */
  constructor(sequence: number, reason: string) {
    super(`simulation replay diverged at sequence ${sequence}: ${reason}`)
    this.name = 'SimulationReplayMismatch'
    this.sequence = sequence
  }
}

const cloneJson = <Value extends SimulationJson>(value: Value): Value => structuredClone(value)
const clonePortable = <Value>(value: Value): Value => structuredClone(value)

/** Render JSON with sorted object keys and finite, JSON-stable numbers. */
function canonicalJson(value: SimulationJson): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('simulation JSON numbers must be finite')
    return JSON.stringify(Object.is(value, -0) ? 0 : value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key] as SimulationJson)}`).join(',')}}`
}

/**
 * Compute a portable SHA-256 hash of a JSON state projection.
 * @param state - game state projected by {@link SimulationRules.snapshot}.
 * @returns lowercase hexadecimal SHA-256 digest of canonical JSON.
 */
export function hashSimulationState(state: SimulationJson): string {
  return createHash('sha256').update(canonicalJson(state)).digest('hex')
}

function assertSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < -0x8000_0000 || seed > 0x7fff_ffff) {
    throw new Error('simulation seed must be a signed 32-bit integer')
  }
}

function assertProtocolVersion(
  version: number,
  subject: 'checkpoint' | 'recording',
): void {
  if (version !== 1) throw new Error(`unsupported simulation ${subject} version ${version}`)
}

function assertCount(count: number): void {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error('simulation tick count must be a non-negative safe integer')
  }
}

function assertRules<State, Command extends SimulationJson, Event extends SimulationJson>(
  rules: SimulationRules<State, Command, Event>,
): void {
  if (rules.id.trim().length === 0) throw new Error('simulation rules id must not be empty')
  const hasRate = rules.tickRate !== undefined
  const hasTick = rules.tick !== undefined
  if (hasRate !== hasTick) throw new Error('simulation rules must declare tickRate and tick together')
  if (rules.tickRate !== undefined && (!Number.isFinite(rules.tickRate) || rules.tickRate <= 0)) {
    throw new Error('simulation tickRate must be a positive finite number')
  }
}

class SeededRandom implements SimulationRandom {
  /** @param generator mutable pure-rand generator owned by one simulation. */
  constructor(private readonly generator: RandomGenerator) {}

  /** @returns a uniformly distributed number in the half-open interval `[0, 1)`. */
  float(): number {
    return (this.generator.next() >>> 0) / 0x1_0000_0000
  }

  /** @inheritdoc */
  integer(minimum: number, maximum: number): number {
    if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum > maximum) {
      throw new Error('simulation random integer bounds must be ordered safe integers')
    }
    return uniformInt(this.generator, minimum, maximum)
  }
}

interface RestoredRuntime<State> {
  state: State
  seed: number
  tick: number
  sequence: number
  generator: RandomGenerator
  initial: SimulationCheckpoint
}

/** Isolated execution runtime for one game-specific rule adapter. */
export class GameSimulation<
  State,
  Command extends SimulationJson,
  Event extends SimulationJson,
> {
  private state: State
  private readonly seed: number
  private completedTicks: number
  private completedSequence: number
  private readonly generator: RandomGenerator
  private readonly random: SimulationRandom
  private readonly initial: SimulationCheckpoint
  private readonly completedSteps: SimulationStep<Command, Event>[] = []

  /**
   * Start a new simulation from a seed.
   * @param rules - game-specific rule adapter.
   * @param seed - signed 32-bit seed for the runtime's random stream.
   */
  constructor(
    private readonly rules: SimulationRules<State, Command, Event>,
    seed: number,
  ) {
    assertRules(rules)
    assertSeed(seed)
    this.seed = seed
    this.completedTicks = 0
    this.completedSequence = 0
    this.generator = xoroshiro128plus(seed)
    this.random = new SeededRandom(this.generator)
    this.state = rules.create(this.context(0, 0))
    this.initial = this.captureCheckpoint()
  }

  private static restored<
    State,
    Command extends SimulationJson,
    Event extends SimulationJson,
  >(
    rules: SimulationRules<State, Command, Event>,
    checkpoint: SimulationCheckpoint,
  ): GameSimulation<State, Command, Event> {
    assertRules(rules)
    assertSeed(checkpoint.seed)
    assertProtocolVersion(checkpoint.version, 'checkpoint')
    if (checkpoint.rulesId !== rules.id) throw new Error(`checkpoint rules ${checkpoint.rulesId} do not match ${rules.id}`)
    if (checkpoint.determinism !== rules.determinism) {
      throw new Error(`checkpoint determinism ${checkpoint.determinism} does not match ${rules.determinism}`)
    }
    if (!Number.isSafeInteger(checkpoint.tick) || checkpoint.tick < 0) throw new Error('checkpoint tick is invalid')
    if (!Number.isSafeInteger(checkpoint.sequence) || checkpoint.sequence < 0) throw new Error('checkpoint sequence is invalid')
    if (checkpoint.randomState.length !== 4 || checkpoint.randomState.some(value => !Number.isInteger(value))) {
      throw new Error('checkpoint random state is invalid')
    }
    const stateSnapshot = cloneJson(checkpoint.state)
    const actualHash = hashSimulationState(stateSnapshot)
    if (actualHash !== checkpoint.stateHash) throw new Error('checkpoint state hash does not match its state')
    const restored: RestoredRuntime<State> = {
      state: rules.restore(stateSnapshot),
      seed: checkpoint.seed,
      tick: checkpoint.tick,
      sequence: checkpoint.sequence,
      generator: xoroshiro128plusFromState(checkpoint.randomState),
      initial: clonePortable(checkpoint),
    }
    const simulation = Object.create(GameSimulation.prototype) as GameSimulation<State, Command, Event>
    Object.assign(simulation, {
      rules,
      state: restored.state,
      seed: restored.seed,
      completedTicks: restored.tick,
      completedSequence: restored.sequence,
      generator: restored.generator,
      random: new SeededRandom(restored.generator),
      initial: restored.initial,
      completedSteps: [],
    })
    return simulation
  }

  /**
   * Restore a runtime from a portable checkpoint.
   * @param rules - adapter whose id and determinism must match the checkpoint.
   * @param checkpoint - previously captured rollback point.
   * @returns isolated runtime at the checkpoint state.
   */
  static fromCheckpoint<
    State,
    Command extends SimulationJson,
    Event extends SimulationJson,
  >(
    rules: SimulationRules<State, Command, Event>,
    checkpoint: SimulationCheckpoint,
  ): GameSimulation<State, Command, Event> {
    return GameSimulation.restored(rules, checkpoint)
  }

  private context(tick: number, sequence: number): SimulationContext {
    return { tick, sequence, random: this.random }
  }

  private captureCheckpoint(): SimulationCheckpoint {
    const snapshot = cloneJson(this.rules.snapshot(this.state))
    return {
      version: 1,
      rulesId: this.rules.id,
      determinism: this.rules.determinism,
      seed: this.seed,
      tick: this.completedTicks,
      sequence: this.completedSequence,
      randomState: [...this.generator.getState()],
      state: snapshot,
      stateHash: hashSimulationState(snapshot),
    }
  }

  private complete(
    action: SimulationAction<Command>,
    tick: number,
    transition: SimulationTransition<State, Event>,
  ): SimulationStep<Command, Event> {
    this.state = transition.state
    this.completedTicks = tick
    this.completedSequence += 1
    const snapshot = this.rules.snapshot(this.state)
    const step: SimulationStep<Command, Event> = {
      sequence: this.completedSequence,
      tick: this.completedTicks,
      action: clonePortable(action),
      events: transition.events.map(event => cloneJson(event)),
      stateHash: hashSimulationState(snapshot),
    }
    this.completedSteps.push(step)
    return clonePortable(step)
  }

  /**
   * Apply one game command without advancing fixed time.
   * @param command - game-specific validated command.
   * @returns completed action, emitted events, tick, and resulting state hash.
   */
  dispatch(command: Command): SimulationStep<Command, Event> {
    const nextSequence = this.completedSequence + 1
    const copiedCommand = cloneJson(command)
    const transition = this.rules.command(
      this.state,
      copiedCommand,
      this.context(this.completedTicks, nextSequence),
    )
    return this.complete({ kind: 'command', command: copiedCommand }, this.completedTicks, transition)
  }

  /**
   * Advance an optional fixed-tick adapter.
   * @param count - non-negative number of ticks to run.
   * @returns one result per completed tick.
   */
  advance(count = 1): readonly SimulationStep<Command, Event>[] {
    assertCount(count)
    if (this.rules.tick === undefined) throw new Error(`simulation rules ${this.rules.id} do not support fixed ticks`)
    const steps: SimulationStep<Command, Event>[] = []
    for (let index = 0; index < count; index += 1) {
      const tick = this.completedTicks + 1
      const sequence = this.completedSequence + 1
      steps.push(this.complete(
        { kind: 'tick' },
        tick,
        this.rules.tick(this.state, this.context(tick, sequence)),
      ))
    }
    return steps
  }

  /**
   * Capture game state and execution metadata without transferring internal ownership.
   * @returns a portable copy of the current rollback point.
   */
  checkpoint(): SimulationCheckpoint {
    return clonePortable(this.captureCheckpoint())
  }

  /**
   * Project the current game-owned state without exposing its runtime object.
   * @returns the current game state projected into portable JSON.
   */
  snapshot(): SimulationJson {
    return cloneJson(this.rules.snapshot(this.state))
  }

  /**
   * Detach the starting checkpoint and every action completed since that starting point.
   * @returns a replay recording from this runtime's starting checkpoint.
   */
  recording(): SimulationRecording<Command, Event> {
    return clonePortable({
      version: 1,
      rulesId: this.rules.id,
      determinism: this.rules.determinism,
      initial: this.initial,
      steps: this.completedSteps,
    })
  }
}

/**
 * Execute compact commands and tick ranges as an automated simulation scenario.
 * @param rules - game-specific rule adapter.
 * @param seed - signed 32-bit random seed.
 * @param inputs - ordered commands and compact tick ranges.
 * @returns completed simulation with checkpoint and recording access.
 */
export function runSimulationScenario<
  State,
  Command extends SimulationJson,
  Event extends SimulationJson,
>(
  rules: SimulationRules<State, Command, Event>,
  seed: number,
  inputs: readonly SimulationScenarioInput<Command>[],
): GameSimulation<State, Command, Event> {
  const simulation = new GameSimulation(rules, seed)
  for (const input of inputs) {
    switch (input.kind) {
      case 'command':
        simulation.dispatch(input.command)
        break
      case 'ticks':
        simulation.advance(input.count)
        break
      /* v8 ignore next 2 -- SimulationScenarioInput is a closed typed union. */
      default:
        input satisfies never
    }
  }
  return simulation
}

/**
 * Re-run a recording and compare every event list and state hash.
 * @param rules - game adapter matching the recording metadata.
 * @param recording - portable actions and expected results.
 * @returns final runtime and strength of the successful comparison.
 */
export function replaySimulation<
  State,
  Command extends SimulationJson,
  Event extends SimulationJson,
>(
  rules: SimulationRules<State, Command, Event>,
  recording: SimulationRecording<Command, Event>,
): SimulationReplayResult<State, Command, Event> {
  assertProtocolVersion(recording.version, 'recording')
  if (recording.rulesId !== rules.id) throw new Error(`recording rules ${recording.rulesId} do not match ${rules.id}`)
  if (recording.determinism !== rules.determinism) {
    throw new Error(`recording determinism ${recording.determinism} does not match ${rules.determinism}`)
  }
  const simulation = GameSimulation.fromCheckpoint(rules, recording.initial)
  let comparedSteps = 0
  for (const expected of recording.steps) {
    let actual: SimulationStep<Command, Event>
    switch (expected.action.kind) {
      case 'command':
        actual = simulation.dispatch(expected.action.command)
        break
      case 'tick': {
        const advanced = simulation.advance(1)[0]
        /* v8 ignore next -- advance(1) either throws or returns exactly one dense-array entry. */
        if (advanced === undefined) throw new Error('fixed tick produced no simulation step')
        actual = advanced
        break
      }
      /* v8 ignore next 3 -- SimulationAction is a closed typed union. */
      default:
        expected.action satisfies never
        throw new Error('unsupported simulation replay action')
    }
    comparedSteps += 1
    if (actual.sequence !== expected.sequence || actual.tick !== expected.tick) {
      throw new SimulationReplayMismatch(expected.sequence, `expected tick ${expected.tick}, got ${actual.tick}`)
    }
    if (
      canonicalJson(actual.events as unknown as SimulationJson)
      !== canonicalJson(expected.events as unknown as SimulationJson)
    ) {
      throw new SimulationReplayMismatch(expected.sequence, 'emitted events differ')
    }
    if (actual.stateHash !== expected.stateHash) {
      throw new SimulationReplayMismatch(
        expected.sequence,
        `expected state hash ${expected.stateHash}, got ${actual.stateHash}`,
      )
    }
  }
  return {
    status: rules.determinism === 'unmanaged' ? 'unmanaged-match' : 'verified',
    comparedSteps,
    simulation,
  }
}
