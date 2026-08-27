/**
 * Portable player feedback and bounded preview telemetry for browser playtests.
 *
 * A preview adapter validates an untrusted draft, assigns Host-owned identity and adapter
 * metadata, and persists the resulting record. Consumers validate the complete record again
 * before treating it as evidence. The format records observation, not release acceptance.
 *
 * @module @deepseek-ai/dsh-playtest-evidence
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Maximum retained UTF-8 bytes for one state snapshot. */
export const MAX_PLAYTEST_STATE_BYTES = 32_768
/** Maximum retained logs in one evidence record. */
export const MAX_PLAYTEST_LOGS = 50
/** Maximum UTF-8 bytes in an optional player note. */
export const MAX_PLAYTEST_NOTE_BYTES = 16_384

/** Opaque identity assigned to one persisted playtest observation. */
export type PlaytestEvidenceId = Branded<'PlaytestEvidenceId'>
/** Opaque identity assigned to one persisted browser media capture. */
export type GameCaptureEvidenceId = Branded<'GameCaptureEvidenceId'>

/** JSON state accepted from an instrumented game preview. */
export type PlaytestJson = null | boolean | number | string | PlaytestJson[] | { [key: string]: PlaytestJson }

/** Latest accepted state observation from one preview generation. */
export interface PlaytestStateSample {
  readonly sequence: number
  readonly tick?: number
  readonly stateHash?: string
  readonly snapshot: PlaytestJson
}

/** Latest accepted performance observation from one preview generation. */
export interface PlaytestPerformanceSample {
  readonly sequence: number
  readonly fps: number
  readonly frameTimeMs: number
  readonly memoryBytes?: number
}

/** One bounded game log retained in sequence order. */
export interface PlaytestLogSample {
  readonly sequence: number
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
}

/** Bounded telemetry summary saved with one player judgment. */
export interface PlaytestTelemetry {
  readonly sequence: number
  readonly state?: PlaytestStateSample
  readonly performance?: PlaytestPerformanceSample
  readonly logs: readonly PlaytestLogSample[]
}

/** Browser-authored value accepted before Host metadata is assigned. */
export interface PlaytestEvidenceDraft {
  readonly version: 1
  readonly previewUrl: string
  readonly startedAt: number
  readonly endedAt: number
  readonly outcome: 'pass' | 'fail' | 'mixed'
  readonly note?: string
  readonly telemetry: PlaytestTelemetry
}

/** Complete durable record consumed by Harness tools and project automation. */
export interface PlaytestEvidenceRecord extends PlaytestEvidenceDraft {
  readonly id: PlaytestEvidenceId
  readonly createdAt: number
  readonly adapter: string
  readonly generation: string
}

/** Browser-authored metadata accompanying one explicit screen-capture upload. */
export interface GameCaptureEvidenceDraft {
  readonly version: 1
  readonly previewUrl: string
  readonly kind: 'screenshot' | 'video'
  readonly contentType: 'image/png' | 'video/webm'
  readonly width: number
  readonly height: number
  readonly durationMs?: number
}

/** Durable sidecar for one project-owned screenshot or recording file. */
export interface GameCaptureEvidenceRecord extends GameCaptureEvidenceDraft {
  readonly id: GameCaptureEvidenceId
  readonly createdAt: number
  readonly adapter: string
  readonly generation: string
  readonly mediaFile: string
  readonly byteLength: number
}

type RecordValue = Record<string, unknown>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const ADAPTER = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const GENERATION = /^[A-Za-z0-9._-]{1,64}$/u
const PREVIEW_URL = /^\/game-preview\/assets\/[1-9][0-9]*\/index\.html$/u
const PROJECT_FILE = /^(?!\/)(?![A-Za-z]:[\\/])(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*\\)[^\0]+$/u

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function exactKeys(value: RecordValue, keys: readonly string[]): boolean {
  const allowed = new Set(keys)
  return Object.keys(value).every(key => allowed.has(key))
}

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function finiteRange(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

function jsonValue(value: unknown, depth: number, seen: Set<object>, budget: { nodes: number }): value is PlaytestJson {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.length <= 4_096
  if (typeof value !== 'object' || depth > 8 || seen.has(value) || --budget.nodes < 0) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false
  seen.add(value)
  const valid = Array.isArray(value)
    ? value.length <= 1_000 && value.every(item => jsonValue(item, depth + 1, seen, budget))
    : Object.entries(value).length <= 1_000 && Object.entries(value).every(
      ([key, item]) => key.length <= 256 && jsonValue(item, depth + 1, seen, budget),
    )
  seen.delete(value)
  return valid
}

function cloneJson(value: PlaytestJson): PlaytestJson {
  return JSON.parse(JSON.stringify(value)) as PlaytestJson
}

function parseState(value: unknown): PlaytestStateSample | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['sequence', 'tick', 'stateHash', 'snapshot'])
    || !natural(value.sequence)
    || (value.tick !== undefined && !natural(value.tick))
    || (value.stateHash !== undefined
      && (typeof value.stateHash !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value.stateHash)))
    || !jsonValue(value.snapshot, 0, new Set(), { nodes: 2_000 })) return undefined
  const snapshot = cloneJson(value.snapshot)
  if (utf8Bytes(JSON.stringify(snapshot)) > MAX_PLAYTEST_STATE_BYTES) return undefined
  return {
    sequence: value.sequence,
    ...(value.tick === undefined ? {} : { tick: value.tick }),
    ...(value.stateHash === undefined ? {} : { stateHash: value.stateHash }),
    snapshot,
  }
}

function parsePerformance(value: unknown): PlaytestPerformanceSample | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['sequence', 'fps', 'frameTimeMs', 'memoryBytes'])
    || !natural(value.sequence)
    || !finiteRange(value.fps, 1_000)
    || !finiteRange(value.frameTimeMs, 60_000)
    || (value.memoryBytes !== undefined && !natural(value.memoryBytes))) return undefined
  return {
    sequence: value.sequence,
    fps: value.fps,
    frameTimeMs: value.frameTimeMs,
    ...(value.memoryBytes === undefined ? {} : { memoryBytes: value.memoryBytes }),
  }
}

function parseLog(value: unknown): PlaytestLogSample | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['sequence', 'level', 'message'])
    || !natural(value.sequence)
    || !['debug', 'info', 'warn', 'error'].includes(String(value.level))
    || typeof value.message !== 'string'
    || value.message.length === 0
    || value.message.length > 2_000) return undefined
  return {
    sequence: value.sequence,
    level: value.level as PlaytestLogSample['level'],
    message: value.message,
  }
}

function parseTelemetry(value: unknown): PlaytestTelemetry | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['sequence', 'state', 'performance', 'logs'])
    || (value.sequence !== -1 && !natural(value.sequence))
    || !Array.isArray(value.logs)
    || value.logs.length > MAX_PLAYTEST_LOGS) return undefined
  const state = value.state === undefined ? undefined : parseState(value.state)
  if (value.state !== undefined && state === undefined) return undefined
  const performance = value.performance === undefined ? undefined : parsePerformance(value.performance)
  if (value.performance !== undefined && performance === undefined) return undefined
  const sequence = value.sequence
  const logs: PlaytestLogSample[] = []
  for (const raw of value.logs) {
    const log = parseLog(raw)
    if (log === undefined || (logs.at(-1)?.sequence ?? -1) >= log.sequence) return undefined
    logs.push(log)
  }
  const sampleSequences = [state?.sequence, performance?.sequence, logs.at(-1)?.sequence]
    .filter((sequence): sequence is number => sequence !== undefined)
  if (sampleSequences.some(sampleSequence => sampleSequence > sequence)
    || (sampleSequences.length === 0 && sequence !== -1)
    || (sampleSequences.length > 0 && sequence < 0)) return undefined
  return {
    sequence,
    ...(state === undefined ? {} : { state }),
    ...(performance === undefined ? {} : { performance }),
    logs,
  }
}

function parseDraftFields(value: RecordValue): PlaytestEvidenceDraft | undefined {
  if (value.version !== 1
    || typeof value.previewUrl !== 'string'
    || !PREVIEW_URL.test(value.previewUrl)
    || !natural(value.startedAt)
    || !natural(value.endedAt)
    || value.endedAt < value.startedAt
    || !['pass', 'fail', 'mixed'].includes(String(value.outcome))) return undefined
  if (value.note !== undefined
    && (typeof value.note !== 'string'
      || value.note.trim().length === 0
      || utf8Bytes(value.note) > MAX_PLAYTEST_NOTE_BYTES)) return undefined
  const telemetry = parseTelemetry(value.telemetry)
  if (telemetry === undefined) return undefined
  return {
    version: 1,
    previewUrl: value.previewUrl,
    startedAt: value.startedAt,
    endedAt: value.endedAt,
    outcome: value.outcome as PlaytestEvidenceDraft['outcome'],
    ...(value.note === undefined ? {} : { note: value.note }),
    telemetry,
  }
}

/**
 * Validate and copy an untrusted browser evidence draft.
 * @param value - parsed JSON request body.
 * @returns a bounded draft, or `undefined` for unsupported or invalid input.
 */
export function parsePlaytestEvidenceDraft(value: unknown): PlaytestEvidenceDraft | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['version', 'previewUrl', 'startedAt', 'endedAt', 'outcome', 'note', 'telemetry'])) return undefined
  return parseDraftFields(value)
}

/**
 * Validate and copy one complete durable evidence record.
 * @param value - parsed project evidence JSON.
 * @returns a complete record, or `undefined` when any durable field is invalid.
 */
export function parsePlaytestEvidenceRecord(value: unknown): PlaytestEvidenceRecord | undefined {
  if (!isRecord(value)
    || !exactKeys(value, [
      'version', 'id', 'createdAt', 'adapter', 'generation', 'previewUrl', 'startedAt', 'endedAt',
      'outcome', 'note', 'telemetry',
    ])
    || typeof value.id !== 'string'
    || !UUID.test(value.id)
    || !natural(value.createdAt)
    || typeof value.adapter !== 'string'
    || !ADAPTER.test(value.adapter)
    || typeof value.generation !== 'string'
    || !GENERATION.test(value.generation)) return undefined
  const draft = parseDraftFields(value)
  if (draft === undefined) return undefined
  return {
    ...draft,
    id: value.id as PlaytestEvidenceId,
    createdAt: value.createdAt,
    adapter: value.adapter,
    generation: value.generation,
  }
}

/**
 * Add Host-owned identity to one already validated draft.
 * @param draft - validated browser observation.
 * @param metadata - Host-generated identity, time, adapter, and build generation.
 * @returns a copied complete record.
 */
export function createPlaytestEvidenceRecord(
  draft: PlaytestEvidenceDraft,
  metadata: {
    readonly id: string
    readonly createdAt: number
    readonly adapter: string
    readonly generation: string
  },
): PlaytestEvidenceRecord {
  const record = parsePlaytestEvidenceRecord({ ...draft, ...metadata })
  if (record === undefined) throw new TypeError('playtest evidence Host metadata is invalid')
  return record
}

function parseCaptureDraftFields(value: RecordValue): GameCaptureEvidenceDraft | undefined {
  if (value.version !== 1
    || typeof value.previewUrl !== 'string'
    || !PREVIEW_URL.test(value.previewUrl)
    || !['screenshot', 'video'].includes(String(value.kind))
    || !['image/png', 'video/webm'].includes(String(value.contentType))
    || !natural(value.width)
    || value.width < 1
    || value.width > 32_768
    || !natural(value.height)
    || value.height < 1
    || value.height > 32_768) return undefined
  const common = {
    version: 1,
    previewUrl: value.previewUrl,
    width: value.width,
    height: value.height,
  } as const
  if (value.kind === 'screenshot') {
    return value.contentType === 'image/png' && value.durationMs === undefined
      ? { ...common, kind: 'screenshot', contentType: 'image/png' }
      : undefined
  }
  return value.contentType === 'video/webm' && natural(value.durationMs) && value.durationMs >= 1
    ? { ...common, kind: 'video', contentType: 'video/webm', durationMs: value.durationMs }
    : undefined
}

/**
 * Validate and copy untrusted browser media metadata before accepting bytes.
 * @param value - metadata reconstructed from same-origin request headers.
 * @returns a bounded screenshot or video draft, or `undefined` for invalid input.
 */
export function parseGameCaptureEvidenceDraft(value: unknown): GameCaptureEvidenceDraft | undefined {
  if (!isRecord(value)
    || !exactKeys(value, ['version', 'previewUrl', 'kind', 'contentType', 'width', 'height', 'durationMs'])) {
    return undefined
  }
  return parseCaptureDraftFields(value)
}

/**
 * Validate and copy one durable capture sidecar read from a game project.
 * @param value - parsed project capture metadata.
 * @returns a complete record, or `undefined` when any field is invalid.
 */
export function parseGameCaptureEvidenceRecord(value: unknown): GameCaptureEvidenceRecord | undefined {
  if (!isRecord(value)
    || !exactKeys(value, [
      'version', 'id', 'createdAt', 'adapter', 'generation', 'previewUrl', 'kind', 'contentType',
      'width', 'height', 'durationMs', 'mediaFile', 'byteLength',
    ])
    || typeof value.id !== 'string'
    || !UUID.test(value.id)
    || !natural(value.createdAt)
    || typeof value.adapter !== 'string'
    || !ADAPTER.test(value.adapter)
    || typeof value.generation !== 'string'
    || !GENERATION.test(value.generation)
    || typeof value.mediaFile !== 'string'
    || !PROJECT_FILE.test(value.mediaFile)
    || !natural(value.byteLength)
    || value.byteLength < 1) return undefined
  const draft = parseCaptureDraftFields(value)
  if (draft === undefined
    || (draft.kind === 'screenshot' && !value.mediaFile.endsWith('.png'))
    || (draft.kind === 'video' && !value.mediaFile.endsWith('.webm'))) return undefined
  return {
    ...draft,
    id: value.id as GameCaptureEvidenceId,
    createdAt: value.createdAt,
    adapter: value.adapter,
    generation: value.generation,
    mediaFile: value.mediaFile,
    byteLength: value.byteLength,
  }
}

/**
 * Add trusted Host identity and storage metadata to one validated capture draft.
 * @param draft - validated browser capture metadata.
 * @param metadata - Host-generated identity, adapter, generation, path, and byte count.
 * @returns a copied durable capture sidecar.
 */
export function createGameCaptureEvidenceRecord(
  draft: GameCaptureEvidenceDraft,
  metadata: {
    readonly id: string
    readonly createdAt: number
    readonly adapter: string
    readonly generation: string
    readonly mediaFile: string
    readonly byteLength: number
  },
): GameCaptureEvidenceRecord {
  const record = parseGameCaptureEvidenceRecord({ ...draft, ...metadata })
  if (record === undefined) throw new TypeError('game capture evidence Host metadata is invalid')
  return record
}
