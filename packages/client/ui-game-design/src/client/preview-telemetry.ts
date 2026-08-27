/** Bounded protocol accepted from the opaque-origin game preview iframe. */

/** Stable protocol discriminator posted by an instrumented game preview. */
export const GAME_PREVIEW_TELEMETRY_PROTOCOL = 'dsh-game-preview'

/** Maximum retained UTF-8 bytes for one state snapshot. */
export const MAX_GAME_PREVIEW_STATE_BYTES = 32_768

/** Maximum retained log entries for one mounted preview generation. */
export const MAX_GAME_PREVIEW_LOGS = 50

/** JSON value accepted in a game state snapshot. */
export type GamePreviewJson = null | boolean | number | string | GamePreviewJson[] | { [key: string]: GamePreviewJson }

interface GamePreviewTelemetryBase {
  protocol: typeof GAME_PREVIEW_TELEMETRY_PROTOCOL
  version: 1
  sequence: number
}

/** Validated state, log, or performance sample emitted by a game preview. */
export type GamePreviewTelemetry =
  | GamePreviewTelemetryBase & {
    kind: 'state'
    tick?: number
    stateHash?: string
    snapshot: GamePreviewJson
  }
  | GamePreviewTelemetryBase & {
    kind: 'log'
    level: 'debug' | 'info' | 'warn' | 'error'
    message: string
  }
  | GamePreviewTelemetryBase & {
    kind: 'performance'
    fps: number
    frameTimeMs: number
    memoryBytes?: number
  }

type RecordValue = Record<string, unknown>

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function finiteRange(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum
}

function jsonValue(value: unknown, depth: number, seen: Set<object>, budget: { nodes: number }): value is GamePreviewJson {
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

function common(value: RecordValue): value is RecordValue & GamePreviewTelemetryBase {
  return value.protocol === GAME_PREVIEW_TELEMETRY_PROTOCOL
    && value.version === 1
    && natural(value.sequence)
}

/**
 * Validate one untrusted iframe message and copy its accepted fields.
 * @param value - structured-clone value from `MessageEvent.data`.
 * @returns a bounded protocol value, or `undefined` when validation fails.
 */
export function parseGamePreviewTelemetry(value: unknown): GamePreviewTelemetry | undefined {
  if (!isRecord(value) || !common(value)) return undefined
  if (value.kind === 'log') {
    if (!['debug', 'info', 'warn', 'error'].includes(String(value.level))
      || typeof value.message !== 'string' || value.message.length === 0 || value.message.length > 2_000) return undefined
    return {
      protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
      version: 1,
      sequence: value.sequence,
      kind: 'log',
      level: value.level as 'debug' | 'info' | 'warn' | 'error',
      message: value.message,
    }
  }
  if (value.kind === 'performance') {
    if (!finiteRange(value.fps, 1_000) || !finiteRange(value.frameTimeMs, 60_000)
      || (value.memoryBytes !== undefined && !natural(value.memoryBytes))) return undefined
    return {
      protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
      version: 1,
      sequence: value.sequence,
      kind: 'performance',
      fps: value.fps,
      frameTimeMs: value.frameTimeMs,
      ...(value.memoryBytes === undefined ? {} : { memoryBytes: value.memoryBytes }),
    }
  }
  if (value.kind !== 'state' || !jsonValue(value.snapshot, 0, new Set(), { nodes: 2_000 })) return undefined
  if (value.tick !== undefined && !natural(value.tick)) return undefined
  if (value.stateHash !== undefined
    && (typeof value.stateHash !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value.stateHash))) return undefined
  const encoded = JSON.stringify(value.snapshot)
  if (new TextEncoder().encode(encoded).byteLength > MAX_GAME_PREVIEW_STATE_BYTES) return undefined
  return {
    protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
    version: 1,
    sequence: value.sequence,
    kind: 'state',
    ...(value.tick === undefined ? {} : { tick: value.tick }),
    ...(value.stateHash === undefined ? {} : { stateHash: value.stateHash }),
    snapshot: value.snapshot,
  }
}
