/** Same-origin browser client for the Godot Web build trigger. */

import type {
  GamePreviewBuildFailureCode, GamePreviewBuildResponse, GamePreviewProjectInfo,
} from '../types.ts'
import type { GamePreviewTelemetry } from './preview-telemetry.ts'

const BUILD_PATH = '/game-preview/build'
const EVIDENCE_PATH = '/game-preview/evidence'
const CAPTURE_PATH = '/game-preview/capture'
const FAILURE_CODES: ReadonlySet<string> = new Set<GamePreviewBuildFailureCode>([
  'PROJECT_INVALID',
  'COMMAND_UNAVAILABLE',
  'EXPORT_TIMEOUT',
  'EXPORT_FAILED',
  'OUTPUT_INVALID',
  'HOST_ERROR',
])
const EVIDENCE_FAILURE_CODES = new Set([
  'REQUEST_TOO_LARGE', 'REQUEST_INVALID', 'BUILD_UNKNOWN', 'SAVE_FAILED', 'HOST_ERROR',
])

/** Browser-only failure added when no valid host response is available. */
export type GamePreviewClientFailureCode = GamePreviewBuildFailureCode | 'NETWORK_ERROR' | 'PROTOCOL_ERROR'

/** Result consumed by the Game presentation component. */
export type GamePreviewClientResult =
  | Extract<GamePreviewBuildResponse, { ok: true }>
  | {
    ok: false
    project?: GamePreviewProjectInfo
    code: GamePreviewClientFailureCode
    message: string
    diagnostics: string
  }

/** Browser-owned playtest value sent only after explicit player submission. */
export interface GamePreviewEvidenceDraft {
  version: 1
  previewUrl: string
  startedAt: number
  endedAt: number
  outcome: 'pass' | 'fail' | 'mixed'
  note?: string
  telemetry: {
    sequence: number
    state?: Omit<Extract<GamePreviewTelemetry, { kind: 'state' }>, 'protocol' | 'version' | 'kind'>
    performance?: Omit<Extract<GamePreviewTelemetry, { kind: 'performance' }>, 'protocol' | 'version' | 'kind'>
    logs: Array<Omit<Extract<GamePreviewTelemetry, { kind: 'log' }>, 'protocol' | 'version' | 'kind'>>
  }
}

/** Result consumed by the explicit player-feedback form. */
export type GamePreviewEvidenceClientResult =
  | { ok: true; evidenceFile: string }
  | {
    ok: false
    code: string
    message: string
  }

/** Browser-produced media and metadata sent after explicit screen-share consent. */
export interface GamePreviewCaptureDraft {
  previewUrl: string
  kind: 'screenshot' | 'video'
  blob: Blob
  width: number
  height: number
  durationMs?: number
}

/** Result consumed by the screenshot and recording controls. */
export type GamePreviewCaptureClientResult =
  | {
    ok: true
    kind: 'screenshot' | 'video'
    mediaFile: string
    metadataFile: string
    byteLength: number
  }
  | {
    ok: false
    code: string
    message: string
  }

function parseBuildResponse(value: unknown): GamePreviewBuildResponse | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const project = parseProjectInfo(record.project)
  if (project === undefined) return undefined
  if (record.ok === true) {
    return typeof record.previewUrl === 'string'
      && record.previewUrl.startsWith('/game-preview/assets/')
      && record.previewUrl.endsWith('/index.html')
      && typeof record.captureLimits === 'object'
      && record.captureLimits !== null
      && Number.isSafeInteger((record.captureLimits as Record<string, unknown>).maxScreenshotBytes)
      && Number((record.captureLimits as Record<string, unknown>).maxScreenshotBytes) > 0
      && Number.isSafeInteger((record.captureLimits as Record<string, unknown>).maxRecordingBytes)
      && Number((record.captureLimits as Record<string, unknown>).maxRecordingBytes) > 0
      && Number.isSafeInteger((record.captureLimits as Record<string, unknown>).maxRecordingDurationMs)
      && Number((record.captureLimits as Record<string, unknown>).maxRecordingDurationMs) > 0
      ? {
        ok: true,
        project,
        previewUrl: record.previewUrl,
        captureLimits: record.captureLimits as Extract<GamePreviewBuildResponse, { ok: true }>['captureLimits'],
      }
      : undefined
  }
  if (record.ok !== false
    || typeof record.code !== 'string'
    || !FAILURE_CODES.has(record.code)
    || typeof record.message !== 'string'
    || typeof record.diagnostics !== 'string') return undefined
  return {
    ok: false,
    project,
    code: record.code as GamePreviewBuildFailureCode,
    message: record.message,
    diagnostics: record.diagnostics,
  }
}

function parseProjectInfo(value: unknown): GamePreviewProjectInfo | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string'
    || record.name.length < 1
    || record.name.length > 1_024
    || record.name.includes('/')
    || record.name.includes('\\')
    || typeof record.path !== 'string'
    || record.path.length < 1
    || record.path.length > 4_096
    || (!record.path.startsWith('/')
      && !/^[A-Za-z]:[\\/]/u.test(record.path)
      && !record.path.startsWith('\\\\'))
    || typeof record.bundledExample !== 'boolean') return undefined
  return {
    name: record.name,
    path: record.path,
    bundledExample: record.bundledExample,
  }
}

/**
 * Trigger one export of the Host process's fixed Godot project root.
 * Network and malformed-response failures are returned as data so an existing
 * playable generation remains mounted while the UI reports the failure.
 * @returns the new immutable preview URL or a displayable failure.
 */
export async function requestGamePreviewBuild(): Promise<GamePreviewClientResult> {
  let response: Response
  try {
    response = await globalThis.fetch(BUILD_PATH, {
      method: 'POST',
      headers: { accept: 'application/json' },
    })
  } catch (error) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
      diagnostics: '',
    }
  }
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    return {
      ok: false,
      code: 'PROTOCOL_ERROR',
      message: error instanceof Error ? error.message : String(error),
      diagnostics: '',
    }
  }
  return parseBuildResponse(raw) ?? {
    ok: false,
    code: 'PROTOCOL_ERROR',
    message: `Invalid game preview response (HTTP ${String(response.status)}).`,
    diagnostics: '',
  }
}

function parseEvidenceResponse(value: unknown): GamePreviewEvidenceClientResult | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (record.ok === true) {
    return typeof record.evidenceFile === 'string'
      && !record.evidenceFile.startsWith('/')
      && !record.evidenceFile.includes('\\')
      && !record.evidenceFile.split('/').includes('..')
      && record.evidenceFile.endsWith('.json')
      ? { ok: true, evidenceFile: record.evidenceFile }
      : undefined
  }
  if (record.ok !== false
    || typeof record.code !== 'string'
    || !EVIDENCE_FAILURE_CODES.has(record.code)
    || typeof record.message !== 'string') return undefined
  return { ok: false, code: record.code, message: record.message }
}

/**
 * Persist one player judgment and its bounded accepted telemetry summary.
 * @param draft - current preview generation, timing, feedback, and telemetry.
 * @returns the project-relative evidence file or a displayable failure.
 */
export async function requestGamePreviewEvidence(
  draft: GamePreviewEvidenceDraft,
): Promise<GamePreviewEvidenceClientResult> {
  let response: Response
  try {
    response = await globalThis.fetch(EVIDENCE_PATH, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(draft),
    })
  } catch (error) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    return {
      ok: false,
      code: 'PROTOCOL_ERROR',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  return parseEvidenceResponse(raw) ?? {
    ok: false,
    code: 'PROTOCOL_ERROR',
    message: `Invalid game preview evidence response (HTTP ${String(response.status)}).`,
  }
}

function safeProjectFile(value: unknown, extension: string): value is string {
  return typeof value === 'string'
    && !value.startsWith('/')
    && !value.includes('\\')
    && !value.split('/').includes('..')
    && value.endsWith(extension)
}

function parseCaptureResponse(value: unknown): GamePreviewCaptureClientResult | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (record.ok === true) {
    if (!['screenshot', 'video'].includes(String(record.kind))
      || !safeProjectFile(record.mediaFile, record.kind === 'screenshot' ? '.png' : '.webm')
      || !safeProjectFile(record.metadataFile, '.json')
      || !Number.isSafeInteger(record.byteLength)
      || Number(record.byteLength) < 1) return undefined
    return {
      ok: true,
      kind: record.kind as 'screenshot' | 'video',
      mediaFile: record.mediaFile,
      metadataFile: record.metadataFile,
      byteLength: Number(record.byteLength),
    }
  }
  if (record.ok !== false
    || typeof record.code !== 'string'
    || !EVIDENCE_FAILURE_CODES.has(record.code)
    || typeof record.message !== 'string') return undefined
  return { ok: false, code: record.code, message: record.message }
}

/**
 * Persist one user-authorized screenshot or recording against an active preview generation.
 * @param draft - binary media plus dimensions, generation URL, and optional duration.
 * @returns project-relative media and sidecar paths or a displayable failure.
 */
export async function requestGamePreviewCapture(
  draft: GamePreviewCaptureDraft,
): Promise<GamePreviewCaptureClientResult> {
  let response: Response
  try {
    const contentType = draft.blob.type.split(';', 1).at(0)?.toLowerCase() ?? ''
    response = await globalThis.fetch(CAPTURE_PATH, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': contentType,
        'x-dsh-game-preview-url': draft.previewUrl,
        'x-dsh-game-capture-kind': draft.kind,
        'x-dsh-game-capture-width': String(draft.width),
        'x-dsh-game-capture-height': String(draft.height),
        ...(draft.durationMs === undefined
          ? {}
          : { 'x-dsh-game-capture-duration-ms': String(draft.durationMs) }),
      },
      body: draft.blob,
    })
  } catch (error) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    return {
      ok: false,
      code: 'PROTOCOL_ERROR',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  return parseCaptureResponse(raw) ?? {
    ok: false,
    code: 'PROTOCOL_ERROR',
    message: `Invalid game preview capture response (HTTP ${String(response.status)}).`,
  }
}
