import { describe, expect, it } from 'vitest'
import {
  createGameCaptureEvidenceRecord,
  createPlaytestEvidenceRecord,
  MAX_PLAYTEST_LOGS,
  MAX_PLAYTEST_NOTE_BYTES,
  MAX_PLAYTEST_STATE_BYTES,
  parseGameCaptureEvidenceDraft,
  parseGameCaptureEvidenceRecord,
  parsePlaytestEvidenceDraft,
  parsePlaytestEvidenceRecord,
} from '../src/index.ts'

const CAPTURE_ID = '019c1d2e-3f40-7123-8123-123456789abc'

function screenshotCapture(): Record<string, unknown> {
  return {
    version: 1,
    previewUrl: '/game-preview/assets/7/index.html',
    kind: 'screenshot',
    contentType: 'image/png',
    width: 1_280,
    height: 720,
  }
}

function videoCapture(): Record<string, unknown> {
  return {
    ...screenshotCapture(),
    kind: 'video',
    contentType: 'video/webm',
    durationMs: 2_500,
  }
}

function draft(): Record<string, unknown> {
  return {
    version: 1,
    previewUrl: '/game-preview/assets/7/index.html',
    startedAt: 10,
    endedAt: 20,
    outcome: 'mixed',
    note: 'movement feels heavy',
    telemetry: {
      sequence: 4,
      state: { sequence: 1, tick: 2, stateHash: 'tick:2', snapshot: { score: 3 } },
      performance: { sequence: 2, fps: 59.5, frameTimeMs: 16.8, memoryBytes: 2_048 },
      logs: [
        { sequence: 3, level: 'info', message: 'started' },
        { sequence: 4, level: 'warn', message: 'slow frame' },
      ],
    },
  }
}

describe('playtest evidence format', () => {
  it('copies a complete draft and adds validated Host metadata', () => {
    const raw = draft()
    const parsed = parsePlaytestEvidenceDraft(raw)
    expect(parsed).toEqual(raw)
    ;((raw.telemetry as { state: { snapshot: { score: number } } }).state.snapshot.score) = 99
    expect(parsed?.telemetry.state?.snapshot).toEqual({ score: 3 })

    const record = createPlaytestEvidenceRecord(parsed!, {
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '7',
    })
    expect(parsePlaytestEvidenceRecord(record)).toEqual(record)
    expect(() => createPlaytestEvidenceRecord(parsed!, {
      id: 'not-an-id',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '7',
    })).toThrow(/Host metadata is invalid/)
  })

  it('accepts feedback without instrumentation and optional sample fields', () => {
    expect(parsePlaytestEvidenceDraft({
      version: 1,
      previewUrl: '/game-preview/assets/1/index.html',
      startedAt: 0,
      endedAt: 0,
      outcome: 'pass',
      telemetry: { sequence: -1, logs: [] },
    })).toMatchObject({ outcome: 'pass', telemetry: { sequence: -1, logs: [] } })
    expect(parsePlaytestEvidenceDraft({
      version: 1,
      previewUrl: '/game-preview/assets/1/index.html',
      startedAt: 0,
      endedAt: 1,
      outcome: 'fail',
      telemetry: {
        sequence: 2,
        state: { sequence: 1, snapshot: null },
        performance: { sequence: 2, fps: 0, frameTimeMs: 0 },
        logs: [],
      },
    })).toMatchObject({
      telemetry: {
        state: { sequence: 1, snapshot: null },
        performance: { sequence: 2, fps: 0, frameTimeMs: 0 },
      },
    })
  })

  it('rejects invalid draft envelopes, feedback, and timing', () => {
    const invalid: unknown[] = [
      null,
      [],
      { ...draft(), extra: true },
      { ...draft(), version: 2 },
      { ...draft(), previewUrl: '/other/7/index.html' },
      { ...draft(), startedAt: -1 },
      { ...draft(), startedAt: 1.5 },
      { ...draft(), endedAt: '20' },
      { ...draft(), endedAt: 1 },
      { ...draft(), outcome: 'unknown' },
      { ...draft(), note: 1 },
      { ...draft(), note: '' },
      { ...draft(), note: ' '.repeat(3) },
      { ...draft(), note: '界'.repeat(Math.ceil(MAX_PLAYTEST_NOTE_BYTES / 3) + 1) },
      { ...draft(), telemetry: null },
    ]
    for (const value of invalid) expect(parsePlaytestEvidenceDraft(value)).toBeUndefined()
  })

  it('rejects invalid state, performance, and log samples', () => {
    const telemetry = draft().telemetry as Record<string, unknown>
    const withTelemetry = (override: Record<string, unknown>): unknown => ({
      ...draft(),
      telemetry: { ...telemetry, ...override },
    })
    const invalid: unknown[] = [
      withTelemetry({ extra: true }),
      withTelemetry({ sequence: -2 }),
      withTelemetry({ sequence: 3 }),
      withTelemetry({ sequence: 1, state: undefined, performance: undefined, logs: [] }),
      withTelemetry({ logs: Array.from({ length: MAX_PLAYTEST_LOGS + 1 }, (_, sequence) => ({
        sequence, level: 'info', message: 'x',
      })) }),
      withTelemetry({ state: null }),
      withTelemetry({ state: { sequence: 1, snapshot: null, extra: true } }),
      withTelemetry({ state: { sequence: 1.5, snapshot: null } }),
      withTelemetry({ state: { sequence: 1, snapshot: { value: Number.NaN } } }),
      withTelemetry({ state: { sequence: 1, tick: -1, snapshot: null } }),
      withTelemetry({ state: { sequence: 1, stateHash: 'bad hash', snapshot: null } }),
      withTelemetry({ state: { sequence: 1, snapshot: 'x'.repeat(MAX_PLAYTEST_STATE_BYTES + 1) } }),
      withTelemetry({ performance: null }),
      withTelemetry({ performance: { sequence: 2, fps: 1, frameTimeMs: 1, extra: true } }),
      withTelemetry({ performance: { sequence: 2.5, fps: 1, frameTimeMs: 1 } }),
      withTelemetry({ performance: { sequence: 2, fps: -1, frameTimeMs: 1 } }),
      withTelemetry({ performance: { sequence: 2, fps: 1_001, frameTimeMs: 1 } }),
      withTelemetry({ performance: { sequence: 2, fps: 1, frameTimeMs: Number.NaN } }),
      withTelemetry({ performance: { sequence: 2, fps: 1, frameTimeMs: 60_001 } }),
      withTelemetry({ performance: { sequence: 2, fps: 1, frameTimeMs: 1, memoryBytes: -1 } }),
      withTelemetry({ logs: [null] }),
      withTelemetry({ logs: [{ sequence: 3, level: 'info', message: 'x', extra: true }] }),
      withTelemetry({ logs: [{ sequence: -1, level: 'info', message: 'x' }] }),
      withTelemetry({ logs: [{ sequence: 3, level: 'trace', message: 'x' }] }),
      withTelemetry({ logs: [{ sequence: 3, level: 'info', message: '' }] }),
      withTelemetry({ logs: [{ sequence: 3, level: 'info', message: 'x'.repeat(2_001) }] }),
      withTelemetry({ logs: [
        { sequence: 3, level: 'info', message: 'x' },
        { sequence: 3, level: 'info', message: 'y' },
      ] }),
    ]
    for (const value of invalid) expect(parsePlaytestEvidenceDraft(value)).toBeUndefined()
  })

  it('rejects every bounded JSON alternative that cannot be persisted', () => {
    const telemetry = draft().telemetry as Record<string, unknown>
    const withSnapshot = (snapshot: unknown): unknown => ({
      ...draft(),
      telemetry: { ...telemetry, state: { sequence: 1, snapshot } },
    })
    expect(parsePlaytestEvidenceDraft(withSnapshot([null, true, 2, 'x'])))
      .toMatchObject({ telemetry: { state: { snapshot: [null, true, 2, 'x'] } } })
    for (const snapshot of [
      () => undefined,
      Number.NaN,
      'x'.repeat(4_097),
      new Date(),
      Array.from({ length: 1_001 }, () => null),
      { ['x'.repeat(257)]: null },
    ]) expect(parsePlaytestEvidenceDraft(withSnapshot(snapshot))).toBeUndefined()

    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    expect(parsePlaytestEvidenceDraft(withSnapshot(cyclic))).toBeUndefined()
    let deep: unknown = null
    for (let index = 0; index < 10; index += 1) deep = { child: deep }
    expect(parsePlaytestEvidenceDraft(withSnapshot(deep))).toBeUndefined()
    const manyNodes = Array.from({ length: 1_000 }, () => [{}, {}])
    expect(parsePlaytestEvidenceDraft(withSnapshot(manyNodes))).toBeUndefined()
    expect(parsePlaytestEvidenceDraft(withSnapshot(
      Array.from({ length: 20 }, () => 'x'.repeat(2_000)),
    ))).toBeUndefined()
  })

  it('rejects invalid durable metadata and unknown record fields', () => {
    const parsed = parsePlaytestEvidenceDraft(draft())!
    const base = {
      ...parsed,
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '7',
    }
    const invalid: unknown[] = [
      null,
      { ...base, extra: true },
      { ...base, id: 'bad' },
      { ...base, createdAt: -1 },
      { ...base, adapter: 'Godot Web' },
      { ...base, generation: '' },
      { ...base, outcome: 'unknown' },
    ]
    for (const value of invalid) expect(parsePlaytestEvidenceRecord(value)).toBeUndefined()
  })
})

describe('game capture evidence format', () => {
  it('copies screenshot and video drafts and validates Host storage metadata', () => {
    const screenshot = parseGameCaptureEvidenceDraft(screenshotCapture())
    const video = parseGameCaptureEvidenceDraft(videoCapture())
    expect(screenshot).toEqual(screenshotCapture())
    expect(video).toEqual(videoCapture())
    const screenshotRecord = createGameCaptureEvidenceRecord(screenshot!, {
      id: CAPTURE_ID,
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '7',
      mediaFile: 'evidence/captures/shot.png',
      byteLength: 8,
    })
    const videoRecord = createGameCaptureEvidenceRecord(video!, {
      id: CAPTURE_ID,
      createdAt: 31,
      adapter: 'browser-screen-capture',
      generation: '7',
      mediaFile: 'evidence/captures/run.webm',
      byteLength: 12,
    })
    expect(parseGameCaptureEvidenceRecord(screenshotRecord)).toEqual(screenshotRecord)
    expect(parseGameCaptureEvidenceRecord(videoRecord)).toEqual(videoRecord)
  })

  it('rejects malformed capture drafts and mismatched media metadata', () => {
    const invalidDrafts: unknown[] = [
      null,
      [],
      { ...screenshotCapture(), extra: true },
      { ...screenshotCapture(), version: 2 },
      { ...screenshotCapture(), previewUrl: '/other/7/index.html' },
      { ...screenshotCapture(), kind: 'audio' },
      { ...screenshotCapture(), contentType: 'image/jpeg' },
      { ...screenshotCapture(), width: 0 },
      { ...screenshotCapture(), width: 32_769 },
      { ...screenshotCapture(), width: 1.5 },
      { ...screenshotCapture(), height: 0 },
      { ...screenshotCapture(), height: 32_769 },
      { ...screenshotCapture(), durationMs: 1 },
      { ...screenshotCapture(), kind: 'screenshot', contentType: 'video/webm' },
      { ...videoCapture(), contentType: 'image/png' },
      { ...videoCapture(), durationMs: undefined },
      { ...videoCapture(), durationMs: 0 },
      { ...videoCapture(), durationMs: 1.5 },
    ]
    for (const value of invalidDrafts) expect(parseGameCaptureEvidenceDraft(value)).toBeUndefined()

    const valid = {
      ...screenshotCapture(),
      id: CAPTURE_ID,
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '7',
      mediaFile: 'evidence/captures/shot.png',
      byteLength: 8,
    }
    const invalidRecords: unknown[] = [
      null,
      { ...valid, extra: true },
      { ...valid, id: 'invalid' },
      { ...valid, createdAt: -1 },
      { ...valid, adapter: 'bad adapter' },
      { ...valid, generation: 'bad generation' },
      { ...valid, mediaFile: '/shot.png' },
      { ...valid, mediaFile: '../shot.png' },
      { ...valid, mediaFile: 'evidence\\shot.png' },
      { ...valid, byteLength: 0 },
      { ...valid, mediaFile: 'evidence/captures/shot.webm' },
      { ...valid, kind: 'video', contentType: 'video/webm', durationMs: 1, mediaFile: 'shot.png' },
      { ...valid, width: 0 },
    ]
    for (const value of invalidRecords) expect(parseGameCaptureEvidenceRecord(value)).toBeUndefined()
    expect(() => createGameCaptureEvidenceRecord(parseGameCaptureEvidenceDraft(screenshotCapture())!, {
      id: 'invalid',
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '7',
      mediaFile: 'evidence/captures/shot.png',
      byteLength: 8,
    })).toThrow(/Host metadata is invalid/)
  })
})
