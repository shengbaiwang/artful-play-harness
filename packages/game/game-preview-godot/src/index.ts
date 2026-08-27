/** Host routes for automatic Godot Web export and immutable preview assets. */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-subprocess'
import {
  GAME_PREVIEW_ASSET_PATH, GAME_PREVIEW_BUILD_PATH, GAME_PREVIEW_CAPTURE_PATH, GAME_PREVIEW_EVIDENCE_PATH, GodotPreviewHost,
  type GodotPreviewConfig,
} from './host.ts'

/** Stable Cordis plugin name. */
export const name = 'game-preview-godot'

/** Services required by the host exporter and resource routes. */
export const inject = ['webServer', 'subprocess']

/** Deployment choices for the Godot Web exporter. */
export interface Config {
  /** Godot executable path or bare command in the subprocess provider's execution world. */
  command?: string
  /** Existing Web export preset name from export_presets.cfg. */
  preset?: string
  /** Whether automatic previews use Godot's debug or release export. */
  exportMode?: 'debug' | 'release'
  /** Maximum wall time for one export. */
  timeoutMs?: number
  /** Process-tree TERM-to-KILL grace handed to the subprocess provider. */
  graceMs?: number
  /** Per-stream diagnostic tail retained from Godot stdout and stderr. */
  maxOutputBytes?: number
  /** Successful immutable generations retained until plugin disposal. */
  maxBuilds?: number
  /** Whether the operator selected the bundled demonstration project. */
  bundledExample?: boolean
  /** Project-relative directory that receives explicit browser playtest records. */
  evidenceDirectory?: string
  /** Maximum complete JSON request size accepted for one playtest record. */
  maxEvidenceBytes?: number
  /** Project-relative directory that receives screenshots, recordings, and sidecars. */
  captureDirectory?: string
  /** Maximum complete PNG upload size. */
  maxScreenshotBytes?: number
  /** Maximum complete WebM upload size. */
  maxRecordingBytes?: number
  /** Maximum browser-declared recording duration. */
  maxRecordingDurationMs?: number
}

export const Config: z<Config> = z.object({
  command: z.string().default('godot'),
  preset: z.string().default('Web'),
  exportMode: z.union([z.const('debug'), z.const('release')]).default('release'),
  timeoutMs: z.number().default(120_000),
  graceMs: z.number().default(2_000),
  maxOutputBytes: z.number().default(65_536),
  maxBuilds: z.number().default(2),
  bundledExample: z.boolean().default(false),
  evidenceDirectory: z.string().default('evidence/playtests'),
  maxEvidenceBytes: z.number().default(131_072),
  captureDirectory: z.string().default('evidence/captures'),
  maxScreenshotBytes: z.number().default(8_388_608),
  maxRecordingBytes: z.number().default(67_108_864),
  maxRecordingDurationMs: z.number().default(300_000),
})

type ResolvedConfig = Required<Config>

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`game-preview-godot: ${name} must be a positive integer`)
  }
}

function resolveConfig(config: Config): GodotPreviewConfig {
  const resolved = config as ResolvedConfig
  if (resolved.command.trim() === '') throw new Error('game-preview-godot: command must be non-empty')
  if (resolved.preset.trim() === '') throw new Error('game-preview-godot: preset must be non-empty')
  assertPositiveInteger('timeoutMs', resolved.timeoutMs)
  assertPositiveInteger('graceMs', resolved.graceMs)
  assertPositiveInteger('maxOutputBytes', resolved.maxOutputBytes)
  assertPositiveInteger('maxBuilds', resolved.maxBuilds)
  assertPositiveInteger('maxEvidenceBytes', resolved.maxEvidenceBytes)
  assertPositiveInteger('maxScreenshotBytes', resolved.maxScreenshotBytes)
  assertPositiveInteger('maxRecordingBytes', resolved.maxRecordingBytes)
  assertPositiveInteger('maxRecordingDurationMs', resolved.maxRecordingDurationMs)
  if (resolved.maxBuilds < 2) throw new Error('game-preview-godot: maxBuilds must be at least 2')
  for (const [name, directory] of [
    ['evidenceDirectory', resolved.evidenceDirectory],
    ['captureDirectory', resolved.captureDirectory],
  ] as const) {
    const segments = directory.split(/[\\/]/u)
    if (directory.trim() === ''
      || directory.startsWith('/')
      || /^[A-Za-z]:[\\/]/u.test(directory)
      || segments.includes('.')
      || segments.includes('..')
      || segments.includes('')) {
      throw new Error(`game-preview-godot: ${name} must be a non-empty project-relative directory`)
    }
  }
  return resolved
}

/**
 * Register the build trigger and generated-resource route for this process's
 * project root.
 * @param ctx - host context carrying Web and subprocess services.
 * @param config - exporter executable, preset, mode, limits, and retention.
 */
export function apply(ctx: Context, config: Config): void {
  const preview = new GodotPreviewHost(
    ctx.subprocess,
    ctx.logger,
    process.cwd(),
    resolveConfig(config),
  )
  ctx.effect(() => {
    const disposeBuild = ctx.webServer.register({
      kind: 'exact',
      path: GAME_PREVIEW_BUILD_PATH,
      handler: (req, res) => preview.handleBuild(req, res),
    })
    const disposeAssets = ctx.webServer.register({
      kind: 'prefix',
      path: GAME_PREVIEW_ASSET_PATH,
      handler: (req, res) => preview.handleAsset(req, res),
    })
    const disposeEvidence = ctx.webServer.register({
      kind: 'exact',
      path: GAME_PREVIEW_EVIDENCE_PATH,
      handler: (req, res) => preview.handleEvidence(req, res),
    })
    const disposeCapture = ctx.webServer.register({
      kind: 'exact',
      path: GAME_PREVIEW_CAPTURE_PATH,
      handler: (req, res) => preview.handleCapture(req, res),
    })
    return async () => {
      disposeBuild()
      disposeAssets()
      disposeEvidence()
      disposeCapture()
      await preview.dispose()
    }
  }, 'game-preview-godot: Web preview routes')
}
