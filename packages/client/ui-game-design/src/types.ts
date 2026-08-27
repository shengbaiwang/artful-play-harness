/** Wire values parsed by the browser Game view. */

/** Stable failure categories returned by the Godot Web build endpoint. */
export type GamePreviewBuildFailureCode =
  | 'PROJECT_INVALID'
  | 'COMMAND_UNAVAILABLE'
  | 'EXPORT_TIMEOUT'
  | 'EXPORT_FAILED'
  | 'OUTPUT_INVALID'
  | 'HOST_ERROR'

/** Fixed project identity displayed by the browser Game view. */
export interface GamePreviewProjectInfo {
  /** Final path segment shown as the project name. */
  name: string
  /** Absolute Host path available as operator-facing hover text. */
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
