import { describe, expect, it } from 'vitest'
import {
  GameSimulation,
  hashSimulationState,
  replaySimulation,
  runSimulationScenario,
  SimulationReplayMismatch,
  type SimulationCheckpoint,
  type SimulationJson,
  type SimulationRecording,
  type SimulationRules,
} from '@deepseek-ai/dsh-game-simulation'

type ExpeditionCommand =
  | { kind: 'explore' }
  | { kind: 'rest'; amount: number }
type ExpeditionEvent =
  | { kind: 'found'; gold: number }
  | { kind: 'rested'; health: number }
interface ExpeditionState {
  health: number
  gold: number
}

const expeditionRules: SimulationRules<ExpeditionState, ExpeditionCommand, ExpeditionEvent> = {
  id: 'tests/seeded-expedition-v1',
  determinism: 'seeded',
  create: () => ({ health: 5, gold: 0 }),
  command: (state, command, context) => {
    switch (command.kind) {
      case 'explore': {
        const gold = context.random.integer(1, 6)
        return {
          state: { health: state.health - 1, gold: state.gold + gold },
          events: [{ kind: 'found', gold }],
        }
      }
      case 'rest': {
        const health = state.health + command.amount
        return { state: { ...state, health }, events: [{ kind: 'rested', health }] }
      }
      default:
        command satisfies never
        throw new Error('unsupported expedition command')
    }
  },
  snapshot: state => ({ health: state.health, gold: state.gold }),
  restore: (snapshot) => {
    const state = snapshot as { health: number; gold: number }
    return { health: state.health, gold: state.gold }
  },
}

type FlightCommand = { kind: 'thrust'; amount: number }
type FlightEvent = { kind: 'crossed'; x: number }
interface FlightState {
  x: number
  velocity: number
  crossed: boolean
}

const flightRules: SimulationRules<FlightState, FlightCommand, FlightEvent> = {
  id: 'tests/fixed-tick-flight-v1',
  determinism: 'strict',
  tickRate: 20,
  create: () => ({ x: 0, velocity: 0, crossed: false }),
  command: (state, command) => ({
    state: { ...state, velocity: state.velocity + command.amount },
    events: [],
  }),
  tick: (state) => {
    const x = state.x + state.velocity
    const crossed = state.crossed || x >= 5
    return {
      state: { ...state, x, crossed },
      events: !state.crossed && crossed ? [{ kind: 'crossed', x }] : [],
    }
  },
  snapshot: state => ({ crossed: state.crossed, velocity: state.velocity, x: state.x }),
  restore: (snapshot) => {
    const state = snapshot as { crossed: boolean; velocity: number; x: number }
    return { crossed: state.crossed, velocity: state.velocity, x: state.x }
  },
}

describe('seeded command simulation', () => {
  it('repeats random outcomes by seed and resumes the random stream from a checkpoint', () => {
    const first = new GameSimulation(expeditionRules, 42)
    const firstFound = first.dispatch({ kind: 'explore' })
    const checkpoint = first.checkpoint()
    const afterCheckpoint = first.dispatch({ kind: 'explore' })

    const sameSeed = new GameSimulation(expeditionRules, 42)
    expect(sameSeed.dispatch({ kind: 'explore' }).events).toEqual(firstFound.events)

    const restored = GameSimulation.fromCheckpoint(expeditionRules, checkpoint)
    expect(restored.dispatch({ kind: 'explore' })).toEqual(afterCheckpoint)
  })

  it('records and verifies commands, events, state hashes, and unmanaged claim strength', () => {
    const simulation = runSimulationScenario<ExpeditionState, ExpeditionCommand, ExpeditionEvent>(expeditionRules, -7, [
      { kind: 'command', command: { kind: 'explore' } },
      { kind: 'command', command: { kind: 'rest', amount: 2 } },
    ])
    const replay = replaySimulation(expeditionRules, simulation.recording())
    expect(replay.status).toBe('verified')
    expect(replay.comparedSteps).toBe(2)
    expect(replay.simulation.checkpoint()).toEqual(simulation.checkpoint())

    const unmanagedRules = { ...expeditionRules, determinism: 'unmanaged' as const }
    const unmanaged = new GameSimulation(unmanagedRules, 8)
    unmanaged.dispatch({ kind: 'explore' })
    expect(replaySimulation(unmanagedRules, unmanaged.recording()).status).toBe('unmanaged-match')
  })
})

describe('fixed-tick simulation', () => {
  it('keeps commands separate from time and emits a crossing event on the owning tick', () => {
    const simulation = runSimulationScenario(flightRules, 0, [
      { kind: 'command', command: { kind: 'thrust', amount: 2 } },
      { kind: 'ticks', count: 3 },
    ])
    const recording = simulation.recording()
    expect(recording.steps.map(step => [step.action.kind, step.tick])).toEqual([
      ['command', 0],
      ['tick', 1],
      ['tick', 2],
      ['tick', 3],
    ])
    expect(recording.steps[3]?.events).toEqual([{ kind: 'crossed', x: 6 }])
    expect(simulation.snapshot()).toEqual({ crossed: true, velocity: 2, x: 6 })
    expect(replaySimulation(flightRules, recording).simulation.snapshot()).toEqual(simulation.snapshot())
  })

  it('rejects fixed-tick calls when a command-only adapter omitted the tick contract', () => {
    const simulation = new GameSimulation(expeditionRules, 1)
    expect(() => simulation.advance()).toThrow(/do not support fixed ticks/)
  })
})

describe('portable hashes and replay failures', () => {
  it('hashes object keys canonically and rejects non-JSON numbers', () => {
    expect(hashSimulationState({ b: 2, a: 1 })).toBe(hashSimulationState({ a: 1, b: 2 }))
    expect(hashSimulationState(-0)).toBe(hashSimulationState(0))
    expect(hashSimulationState([null, true, 'signal'])).toHaveLength(64)
    expect(() => hashSimulationState(Number.NaN)).toThrow(/must be finite/)
  })

  it('detects altered expected events and checkpoint state', () => {
    const simulation = new GameSimulation(expeditionRules, 3)
    simulation.dispatch({ kind: 'explore' })
    const recording = simulation.recording()
    const changed = structuredClone(recording)
    const step = changed.steps[0]
    if (step === undefined) throw new Error('test recording has no step')
    ;(step.events as ExpeditionEvent[]) = [{ kind: 'found', gold: 99 }]
    expect(() => replaySimulation(expeditionRules, changed)).toThrow(SimulationReplayMismatch)

    const checkpoint = structuredClone(simulation.checkpoint())
    ;(checkpoint.state as { gold: number }).gold = 99
    expect(() => GameSimulation.fromCheckpoint(expeditionRules, checkpoint)).toThrow(/hash does not match/)
  })

  it('detects altered replay tick and state hash independently', () => {
    const simulation = new GameSimulation(expeditionRules, 3)
    simulation.dispatch({ kind: 'explore' })

    const changedTick = structuredClone(simulation.recording())
    const tickStep = changedTick.steps[0]
    if (tickStep === undefined) throw new Error('test recording has no step')
    ;(tickStep as { tick: number }).tick = 1
    expect(() => replaySimulation(expeditionRules, changedTick)).toThrow(/expected tick 1, got 0/)

    const changedSequence = structuredClone(simulation.recording())
    const sequenceStep = changedSequence.steps[0]
    if (sequenceStep === undefined) throw new Error('test recording has no step')
    ;(sequenceStep as { sequence: number }).sequence = 2
    expect(() => replaySimulation(expeditionRules, changedSequence)).toThrow(/at sequence 2/)

    const changedHash = structuredClone(simulation.recording())
    const hashStep = changedHash.steps[0]
    if (hashStep === undefined) throw new Error('test recording has no step')
    ;(hashStep as { stateHash: string }).stateHash = '0'.repeat(64)
    const mismatch = (() => {
      try {
        replaySimulation(expeditionRules, changedHash)
      } catch (error) {
        return error
      }
      throw new Error('expected replay mismatch')
    })()
    expect(mismatch).toBeInstanceOf(SimulationReplayMismatch)
    expect(mismatch).toMatchObject({ name: 'SimulationReplayMismatch', sequence: 1 })
    expect(String(mismatch)).toContain('expected state hash')
  })

  it('validates every checkpoint envelope field before restoring game state', () => {
    const checkpoint = new GameSimulation(expeditionRules, 1).checkpoint()
    const invalidCases: Array<[string, (value: SimulationCheckpoint) => void, RegExp]> = [
      ['version', (value) => { (value as { version: number }).version = 2 }, /unsupported.*version 2/],
      ['rules', (value) => { (value as { rulesId: string }).rulesId = 'other' }, /do not match/],
      ['determinism', (value) => { (value as { determinism: 'strict' }).determinism = 'strict' }, /determinism.*does not match/],
      ['seed integer', (value) => { (value as { seed: number }).seed = 1.5 }, /signed 32-bit/],
      ['tick integer', (value) => { (value as { tick: number }).tick = 1.5 }, /tick is invalid/],
      ['tick sign', (value) => { (value as { tick: number }).tick = -1 }, /tick is invalid/],
      ['sequence integer', (value) => { (value as { sequence: number }).sequence = 1.5 }, /sequence is invalid/],
      ['sequence sign', (value) => { (value as { sequence: number }).sequence = -1 }, /sequence is invalid/],
      ['random length', (value) => {
        (value as unknown as { randomState: number[] }).randomState = [1]
      }, /random state is invalid/],
      ['random integer', (value) => { (value.randomState as unknown as number[])[0] = 1.5 }, /random state is invalid/],
    ]
    for (const [_name, change, expected] of invalidCases) {
      const changed = structuredClone(checkpoint)
      change(changed)
      expect(() => GameSimulation.fromCheckpoint(expeditionRules, changed)).toThrow(expected)
    }
  })

  it('validates recording metadata before replay', () => {
    const simulation = new GameSimulation(expeditionRules, 1)
    const recording = simulation.recording()
    const invalidCases: Array<[(value: SimulationRecording<ExpeditionCommand, ExpeditionEvent>) => void, RegExp]> = [
      [(value) => { (value as { version: number }).version = 2 }, /unsupported.*version 2/],
      [(value) => { (value as { rulesId: string }).rulesId = 'other' }, /do not match/],
      [(value) => { (value as { determinism: 'strict' }).determinism = 'strict' }, /determinism.*does not match/],
    ]
    for (const [change, expected] of invalidCases) {
      const changed = structuredClone(recording)
      change(changed)
      expect(() => replaySimulation(expeditionRules, changed)).toThrow(expected)
    }
  })

  it('validates seeds, tick configuration, counts, and random bounds at their owning calls', () => {
    expect(() => new GameSimulation(expeditionRules, 0x8000_0000)).toThrow(/signed 32-bit/)
    expect(() => new GameSimulation(expeditionRules, -0x8000_0001)).toThrow(/signed 32-bit/)
    expect(() => new GameSimulation(expeditionRules, 1.5)).toThrow(/signed 32-bit/)
    expect(() => new GameSimulation({ ...expeditionRules, id: '  ' }, 1)).toThrow(/id must not be empty/)
    const tickRateOnlyRules = { ...expeditionRules, tickRate: 20 }
    expect(() => new GameSimulation(tickRateOnlyRules, 1)).toThrow(/declare tickRate and tick together/)
    const tickOnlyRules: SimulationRules<ExpeditionState, ExpeditionCommand, ExpeditionEvent> = {
      ...expeditionRules,
      tick: state => ({ state, events: [] }),
    }
    expect(() => new GameSimulation(tickOnlyRules, 1)).toThrow(/declare tickRate and tick together/)
    expect(() => new GameSimulation({ ...flightRules, tickRate: 0 }, 1)).toThrow(/positive finite/)
    expect(() => new GameSimulation({ ...flightRules, tickRate: Number.NaN }, 1)).toThrow(/positive finite/)
    const flight = new GameSimulation(flightRules, 1)
    expect(() => flight.advance(-1)).toThrow(/non-negative safe integer/)
    expect(() => flight.advance(1.5)).toThrow(/non-negative safe integer/)
    expect(flight.advance(0)).toEqual([])

    const randomRules: SimulationRules<SimulationJson, { kind: 'go'; case: string }, never> = {
      id: 'tests/random-operations',
      determinism: 'seeded',
      create: () => null,
      command: (state, command, context) => {
        switch (command.case) {
          case 'float':
            return { state: context.random.float(), events: [] }
          case 'minimum':
            context.random.integer(1.5, 2)
            break
          case 'maximum':
            context.random.integer(1, 2.5)
            break
          case 'order':
            context.random.integer(2, 1)
            break
        }
        return { state, events: [] }
      },
      snapshot: state => state,
      restore: state => state,
    }
    const random = new GameSimulation(randomRules, 1)
    expect(random.dispatch({ kind: 'go', case: 'float' }).stateHash).toHaveLength(64)
    for (const invalidCase of ['minimum', 'maximum', 'order']) {
      expect(() => new GameSimulation(randomRules, 1).dispatch({ kind: 'go', case: invalidCase }))
        .toThrow(/ordered safe integers/)
    }
  })
})
