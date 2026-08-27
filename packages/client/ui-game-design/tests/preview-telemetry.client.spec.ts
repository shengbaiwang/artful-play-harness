import { describe, expect, it } from 'vitest'
import {
  GAME_PREVIEW_TELEMETRY_PROTOCOL, MAX_GAME_PREVIEW_STATE_BYTES, parseGamePreviewTelemetry,
} from '../src/client/preview-telemetry.ts'

function message(fields: Record<string, unknown>): Record<string, unknown> {
  return { protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL, version: 1, sequence: 0, ...fields }
}

describe('game preview telemetry protocol', () => {
  it('accepts bounded state, log, and performance samples', () => {
    expect(parseGamePreviewTelemetry(message({
      kind: 'state', tick: 4, stateHash: 'charge:4', snapshot: { charge: 4, won: false },
    }))).toEqual({
      protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
      version: 1,
      sequence: 0,
      kind: 'state',
      tick: 4,
      stateHash: 'charge:4',
      snapshot: { charge: 4, won: false },
    })
    expect(parseGamePreviewTelemetry(message({ kind: 'log', level: 'warn', message: 'bank rejected' })))
      .toMatchObject({ kind: 'log', level: 'warn', message: 'bank rejected' })
    expect(parseGamePreviewTelemetry(message({ kind: 'performance', fps: 60, frameTimeMs: 16.67, memoryBytes: 2_048 })))
      .toMatchObject({ kind: 'performance', fps: 60, frameTimeMs: 16.67, memoryBytes: 2_048 })
  })

  it('rejects incompatible, malformed, cyclic, and oversized messages', () => {
    expect(parseGamePreviewTelemetry({})).toBeUndefined()
    expect(parseGamePreviewTelemetry({ ...message({ kind: 'log', level: 'trace', message: 'x' }), version: 2 })).toBeUndefined()
    expect(parseGamePreviewTelemetry(message({ kind: 'performance', fps: Number.NaN, frameTimeMs: 1 }))).toBeUndefined()
    expect(parseGamePreviewTelemetry(message({ kind: 'state', snapshot: { value: () => undefined } }))).toBeUndefined()
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    expect(parseGamePreviewTelemetry(message({ kind: 'state', snapshot: cyclic }))).toBeUndefined()
    expect(parseGamePreviewTelemetry(message({
      kind: 'state', snapshot: 'x'.repeat(MAX_GAME_PREVIEW_STATE_BYTES + 1),
    }))).toBeUndefined()
  })

  it('covers every bounded JSON and sample-field alternative', () => {
    expect(parseGamePreviewTelemetry(message({ kind: 'state', snapshot: [null, true, 2, 'x'] })))
      .toMatchObject({ kind: 'state', snapshot: [null, true, 2, 'x'] })
    expect(parseGamePreviewTelemetry(message({ kind: 'performance', fps: 0, frameTimeMs: 0 })))
      .toMatchObject({ kind: 'performance', fps: 0, frameTimeMs: 0 })
    for (const value of [
      null,
      [],
      { ...message({ kind: 'log', level: 'info', message: 'x' }), protocol: 'other' },
      { ...message({ kind: 'log', level: 'info', message: 'x' }), version: 2 },
      { ...message({ kind: 'log', level: 'info', message: 'x' }), sequence: -1 },
      message({ kind: 'log', level: 'info', message: 1 }),
      message({ kind: 'log', level: 'info', message: '' }),
      message({ kind: 'log', level: 'info', message: 'x'.repeat(2_001) }),
      message({ kind: 'performance', fps: 1_001, frameTimeMs: 1 }),
      message({ kind: 'performance', fps: 1, frameTimeMs: 60_001 }),
      message({ kind: 'performance', fps: 1, frameTimeMs: 1, memoryBytes: -1 }),
      message({ kind: 'unknown' }),
      message({ kind: 'state', tick: -1, snapshot: null }),
      message({ kind: 'state', stateHash: 1, snapshot: null }),
      message({ kind: 'state', stateHash: 'bad hash', snapshot: null }),
      message({ kind: 'state', snapshot: Number.NaN }),
      message({ kind: 'state', snapshot: 'x'.repeat(4_097) }),
      message({ kind: 'state', snapshot: new Date() }),
      message({ kind: 'state', snapshot: Array.from({ length: 1_001 }, () => null) }),
      message({ kind: 'state', snapshot: { ['x'.repeat(257)]: null } }),
    ]) expect(parseGamePreviewTelemetry(value)).toBeUndefined()

    let deep: unknown = null
    for (let index = 0; index < 10; index += 1) deep = { child: deep }
    expect(parseGamePreviewTelemetry(message({ kind: 'state', snapshot: deep }))).toBeUndefined()
    const manyNodes = Array.from({ length: 1_000 }, () => [{}, {}])
    expect(parseGamePreviewTelemetry(message({ kind: 'state', snapshot: manyNodes }))).toBeUndefined()
    expect(parseGamePreviewTelemetry(message({
      kind: 'state', snapshot: Array.from({ length: 20 }, () => 'x'.repeat(2_000)),
    }))).toBeUndefined()
  })
})
