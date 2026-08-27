/** Wire values returned by the Godot preview Host. */

/** Stable failure categories returned by the Godot Web build endpoint. */
export type GamePreviewBuildFailureCode =
  | 'PROJECT_INVALID'
  | 'COMMAND_UNAVAILABLE'
  | 'EXPORT_TIMEOUT'
  | 'EXPORT_FAILED'
  | 'OUTPUT_INVALID'
  | 'HOST_ERROR'

/** Fixed project identity owned by the current preview Host process. */
export interface GamePreviewProjectInfo {
  /** Final path segment shown as the project name. */
  name: string
  /** Absolute Host path shown only as operator-facing context. */
  path: string
  /** Whether the example launcher selected its bundled demonstration project. */
  bundledExample: boolean
}

/** Result returned after one requested Godot Web export. */
export type GamePreviewBuildResponse =
  | {
    ok: true
    project: GamePreviewProjectInfo
    previewUrl: string
    captureLimits: {
      maxScreenshotBytes: number
      maxRecordingBytes: number
      maxRecordingDurationMs: number
    }
  }
  | {
    ok: false
    project: GamePreviewProjectInfo
    code: GamePreviewBuildFailureCode
    message: string
    diagnostics: string
  }

/** Stable failure categories returned by the playtest-evidence endpoint. */
export type GamePreviewEvidenceFailureCode =
  | 'REQUEST_TOO_LARGE'
  | 'REQUEST_INVALID'
  | 'BUILD_UNKNOWN'
  | 'SAVE_FAILED'
  | 'HOST_ERROR'

/** Result returned after one explicit browser playtest save. */
export type GamePreviewEvidenceResponse =
  | { ok: true; evidenceFile: string }
  | {
    ok: false
    code: GamePreviewEvidenceFailureCode
    message: string
  }

/** Stable failure categories returned by the screen-capture endpoint. */
export type GamePreviewCaptureFailureCode = GamePreviewEvidenceFailureCode

/** Result returned after one explicit screenshot or recording upload. */
export type GamePreviewCaptureResponse =
  | {
    ok: true
    kind: 'screenshot' | 'video'
    mediaFile: string
    metadataFile: string
    byteLength: number
  }
  | {
    ok: false
    code: GamePreviewCaptureFailureCode
    message: string
  }
