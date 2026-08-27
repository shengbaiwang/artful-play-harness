/**
 * Model-facing validation for a versioned game-design specification.
 * @module @deepseek-ai/dsh-experimental-tool-game-design
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  parseGameCaptureEvidenceRecord, parsePlaytestEvidenceRecord,
} from '@deepseek-ai/dsh-playtest-evidence'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Cordis plugin name. */
export const name = 'tool-game-design'
/** Services required by the game-design tool. */
export const inject = ['fs', 'tools', 'systemPrompt']

/** Validation and read limits. */
export interface Config {
  /** Inclusive byte cap for one design specification. */
  maxDesignBytes?: number
  /** Maximum issues returned to the model. */
  maxIssues?: number
  /** Inclusive byte cap for one persisted browser playtest record. */
  maxEvidenceBytes?: number
  /** Inclusive byte cap for one persisted browser capture sidecar. */
  maxCaptureBytes?: number
}

/** Loader schema for the game-design tool. */
export const Config: z<Config> = z.object({
  maxDesignBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(1_048_576),
  maxIssues: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(200),
  maxEvidenceBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(131_072),
  maxCaptureBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(131_072),
})

type ResolvedConfig = Required<Config>

/** One stable validation diagnostic. */
export interface DesignIssue {
  /** Stable code for automation. */
  code: string
  /** JSONPath-like location. */
  path: string
  /** Human-readable correction. */
  message: string
  /** Whether the issue blocks acceptance. */
  severity: 'error' | 'warning'
}

/** Complete validation result before configured issue truncation. */
export interface DesignValidation {
  /** True only when no error exists. */
  valid: boolean
  /** Stable diagnostics in traversal order. */
  issues: DesignIssue[]
  /** Counts used by CI and human review. */
  summary: {
    errors: number
    warnings: number
    pillars: number
    mechanics: number
    milestones: number
    visualChecks: number
    playtests: number
    successMetrics: number
  }
}

type RecordValue = Record<string, unknown>
type CollectionName = 'pillars' | 'coreLoop' | 'mechanics' | 'milestones' | 'visualChecks' | 'playtests' | 'successMetrics'

const COLLECTIONS: readonly CollectionName[] = [
  'pillars', 'coreLoop', 'mechanics', 'milestones', 'visualChecks', 'playtests', 'successMetrics',
]
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const EVIDENCE_PATTERN = /\.(?:png|jpe?g|webp|gif)$/iu

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function add(issues: DesignIssue[], severity: DesignIssue['severity'], code: string, path: string, message: string): void {
  issues.push({ severity, code, path, message })
}

function requireString(record: RecordValue, key: string, path: string, issues: DesignIssue[]): void {
  if (!nonEmpty(record[key])) add(issues, 'error', 'required-string', `${path}.${key}`, 'must be a non-empty string')
}

function stringArray(record: RecordValue, key: string, path: string, issues: DesignIssue[]): string[] {
  const value = record[key]
  if (!Array.isArray(value) || value.length === 0 || value.some(item => !nonEmpty(item))) {
    add(issues, 'error', 'required-string-array', `${path}.${key}`, 'must be a non-empty array of non-empty strings')
    return []
  }
  const strings = value as string[]
  if (new Set(strings).size !== strings.length) add(issues, 'error', 'duplicate-value', `${path}.${key}`, 'must not contain duplicate values')
  return strings
}

function objectArray(root: RecordValue, key: CollectionName, issues: DesignIssue[]): RecordValue[] {
  const value = root[key]
  if (!Array.isArray(value) || value.length === 0) {
    add(issues, 'error', 'required-collection', `$.${key}`, 'must be a non-empty array')
    return []
  }
  const result: RecordValue[] = []
  value.forEach((item, index) => {
    if (!isRecord(item)) add(issues, 'error', 'invalid-entry', `$.${key}[${index}]`, 'must be an object')
    else result.push(item)
  })
  return result
}

function validateIds(items: RecordValue[], collection: CollectionName, issues: DesignIssue[]): Set<string> {
  const ids = new Set<string>()
  items.forEach((item, index) => {
    const path = `$.${collection}[${index}].id`
    if (!nonEmpty(item.id) || !ID_PATTERN.test(item.id)) {
      add(issues, 'error', 'invalid-id', path, 'must use lower-kebab-case')
      return
    }
    if (ids.has(item.id)) add(issues, 'error', 'duplicate-id', path, `duplicates ${JSON.stringify(item.id)}`)
    ids.add(item.id)
  })
  return ids
}

/**
 * Validate one parsed game-design value.
 * @param value - JSON value to inspect.
 * @returns deterministic errors, warnings, and coverage counts.
 */
export function validateGameDesign(value: unknown): DesignValidation {
  const issues: DesignIssue[] = []
  const emptySummary = { pillars: 0, mechanics: 0, milestones: 0, visualChecks: 0, playtests: 0, successMetrics: 0 }
  if (!isRecord(value)) {
    add(issues, 'error', 'invalid-root', '$', 'must be an object')
    return { valid: false, issues, summary: { errors: 1, warnings: 0, ...emptySummary } }
  }
  if (value.version !== 1) add(issues, 'error', 'unsupported-version', '$.version', 'must equal 1')
  if (!isRecord(value.game)) {
    add(issues, 'error', 'required-object', '$.game', 'must be an object')
  } else {
    requireString(value.game, 'title', '$.game', issues)
    requireString(value.game, 'audience', '$.game', issues)
    requireString(value.game, 'targetExperience', '$.game', issues)
    stringArray(value.game, 'platforms', '$.game', issues)
    const session = value.game.sessionMinutes
    if (!isRecord(session)
      || typeof session.min !== 'number' || !Number.isFinite(session.min) || session.min <= 0
      || typeof session.max !== 'number' || !Number.isFinite(session.max) || session.max < session.min) {
      add(issues, 'error', 'invalid-session-duration', '$.game.sessionMinutes', 'must contain positive min and max numbers with min <= max')
    }
  }

  const entries = Object.fromEntries(
    COLLECTIONS.map(key => [key, objectArray(value, key, issues)]),
  ) as Record<CollectionName, RecordValue[]>
  const ids = Object.fromEntries(
    COLLECTIONS.map(key => [key, validateIds(entries[key], key, issues)]),
  ) as Record<CollectionName, Set<string>>

  entries.pillars.forEach((item, index) => {
    const path = `$.pillars[${index}]`
    requireString(item, 'name', path, issues)
    requireString(item, 'playerPromise', path, issues)
    stringArray(item, 'evidence', path, issues)
  })
  entries.mechanics.forEach((item, index) => {
    const path = `$.mechanics[${index}]`
    requireString(item, 'name', path, issues)
    requireString(item, 'playerAction', path, issues)
    requireString(item, 'systemResponse', path, issues)
    requireString(item, 'feedback', path, issues)
    stringArray(item, 'failureStates', path, issues)
    stringArray(item, 'verification', path, issues)
    for (const pillarId of stringArray(item, 'pillarIds', path, issues)) {
      if (!ids.pillars.has(pillarId)) add(issues, 'error', 'unknown-pillar', `${path}.pillarIds`, `references unknown pillar ${JSON.stringify(pillarId)}`)
    }
  })
  entries.coreLoop.forEach((item, index) => {
    const path = `$.coreLoop[${index}]`
    requireString(item, 'playerAction', path, issues)
    requireString(item, 'systemResponse', path, issues)
    requireString(item, 'feedback', path, issues)
    requireString(item, 'reward', path, issues)
    if (!nonEmpty(item.mechanicId) || !ids.mechanics.has(item.mechanicId)) {
      add(issues, 'error', 'unknown-mechanic', `${path}.mechanicId`, 'must reference an existing mechanic')
    }
  })
  entries.milestones.forEach((item, index) => {
    const path = `$.milestones[${index}]`
    requireString(item, 'name', path, issues)
    if (typeof item.budgetHours !== 'number' || !Number.isFinite(item.budgetHours) || item.budgetHours <= 0) {
      add(issues, 'error', 'invalid-budget', `${path}.budgetHours`, 'must be a positive number')
    }
    stringArray(item, 'acceptance', path, issues)
  })
  entries.visualChecks.forEach((item, index) => {
    const path = `$.visualChecks[${index}]`
    requireString(item, 'description', path, issues)
    requireString(item, 'expected', path, issues)
    if (!nonEmpty(item.evidenceFile) || item.evidenceFile.startsWith('/') || item.evidenceFile.split(/[\\/]/u).includes('..') || !EVIDENCE_PATTERN.test(item.evidenceFile)) {
      add(issues, 'error', 'invalid-evidence-file', `${path}.evidenceFile`, 'must be a relative PNG, JPEG, WebP, or GIF path without parent traversal')
    }
  })
  entries.playtests.forEach((item, index) => {
    const path = `$.playtests[${index}]`
    requireString(item, 'scenario', path, issues)
    stringArray(item, 'steps', path, issues)
    stringArray(item, 'assertions', path, issues)
  })
  entries.successMetrics.forEach((item, index) => {
    const path = `$.successMetrics[${index}]`
    requireString(item, 'measurement', path, issues)
    requireString(item, 'threshold', path, issues)
    if (!['telemetry', 'playtest', 'inspection'].includes(String(item.source))) {
      add(issues, 'error', 'invalid-metric-source', `${path}.source`, 'must be telemetry, playtest, or inspection')
    }
  })

  for (const pillarId of ids.pillars) {
    if (!entries.mechanics.some(mechanic => Array.isArray(mechanic.pillarIds) && mechanic.pillarIds.includes(pillarId))) {
      add(issues, 'warning', 'uncovered-pillar', '$.pillars', `pillar ${JSON.stringify(pillarId)} is not covered by a mechanic`)
    }
  }
  for (const mechanicId of ids.mechanics) {
    if (!entries.coreLoop.some(step => step.mechanicId === mechanicId)) {
      add(issues, 'warning', 'unused-mechanic', '$.mechanics', `mechanic ${JSON.stringify(mechanicId)} is absent from the core loop`)
    }
  }

  const errors = issues.filter(issue => issue.severity === 'error').length
  const warnings = issues.length - errors
  return {
    valid: errors === 0,
    issues,
    summary: {
      errors,
      warnings,
      pillars: entries.pillars.length,
      mechanics: entries.mechanics.length,
      milestones: entries.milestones.length,
      visualChecks: entries.visualChecks.length,
      playtests: entries.playtests.length,
      successMetrics: entries.successMetrics.length,
    },
  }
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    valid: { type: 'boolean', required: true },
    issues: {
      type: 'array', required: true, items: {
        type: 'object', additionalProperties: false, properties: {
          code: { type: 'string', required: true },
          path: { type: 'string', required: true },
          message: { type: 'string', required: true },
          severity: { type: 'string', required: true, enum: ['error', 'warning'] },
        },
      },
    },
    truncatedIssues: { type: 'integer', required: true },
    summary: {
      type: 'object', additionalProperties: false, required: true, properties: {
        errors: { type: 'integer', required: true }, warnings: { type: 'integer', required: true },
        pillars: { type: 'integer', required: true }, mechanics: { type: 'integer', required: true },
        milestones: { type: 'integer', required: true }, visualChecks: { type: 'integer', required: true },
        playtests: { type: 'integer', required: true }, successMetrics: { type: 'integer', required: true },
      },
    },
  },
} as const

const EVIDENCE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    id: { type: 'string', required: true },
    createdAt: { type: 'integer', required: true },
    adapter: { type: 'string', required: true },
    generation: { type: 'string', required: true },
    previewUrl: { type: 'string', required: true },
    startedAt: { type: 'integer', required: true },
    endedAt: { type: 'integer', required: true },
    durationMs: { type: 'integer', required: true },
    outcome: { type: 'string', enum: ['pass', 'fail', 'mixed'], required: true },
    note: { type: 'string' },
    telemetry: {
      type: 'object', additionalProperties: false, required: true, properties: {
        sequence: { type: 'integer', required: true },
        tick: { type: 'integer' },
        stateHash: { type: 'string' },
        snapshotJson: { type: 'string' },
        fps: { type: 'number' },
        frameTimeMs: { type: 'number' },
        memoryBytes: { type: 'integer' },
        logs: {
          type: 'array', required: true, items: {
            type: 'object', additionalProperties: false, properties: {
              sequence: { type: 'integer', required: true },
              level: { type: 'string', enum: ['debug', 'info', 'warn', 'error'], required: true },
              message: { type: 'string', required: true },
            },
          },
        },
      },
    },
  },
} as const

const CAPTURE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    id: { type: 'string', required: true },
    createdAt: { type: 'integer', required: true },
    adapter: { type: 'string', required: true },
    generation: { type: 'string', required: true },
    previewUrl: { type: 'string', required: true },
    kind: { type: 'string', enum: ['screenshot', 'video'], required: true },
    contentType: { type: 'string', enum: ['image/png', 'video/webm'], required: true },
    width: { type: 'integer', required: true },
    height: { type: 'integer', required: true },
    durationMs: { type: 'integer' },
    mediaFile: { type: 'string', required: true },
    byteLength: { type: 'integer', required: true },
  },
} as const

/**
 * Register the design validator and its workflow guidance.
 * @param ctx - plugin context carrying filesystem and tool services.
 * @param config - validated deployment limits.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  ctx.systemPrompt.section({
    name: 'game-design:workflow',
    order: 118,
    text: 'Keep the current design in version-1 game-design.json. Run game_design_validate after changing it. Read browser playtest evidence with game_playtest_read before acting on player feedback or telemetry. Read capture metadata with game_capture_read before citing a saved screenshot or recording; inspect a returned screenshot path with read_image when that tool is available. Treat engine behavior, deterministic playtests, browser observations, and saved visual evidence as separate evidence: no single source proves that the game is accepted.',
  })
  ctx.tools.register(defineTool({
    name: 'game_design_validate',
    description: 'Validate a version-1 game-design.json and report actionable design, reference, evidence, and acceptance gaps.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Design JSON path, normally game-design.json.' },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (!exec.agent) throw new Error('game_design_validate requires an owning agent session')
      if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const cwd = exec.agent.session.header.cwd
      const target = await ctx.fs.resolve(args.file_path, { ...cwd === undefined ? {} : { cwd }, signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (info === undefined) throw new Error(`game design not found: ${target.displayPath}`)
      if (info.type !== 'file') throw new Error(`game design is not a regular file: ${target.displayPath}`)
      const bytes = await ctx.fs.readBytes(target, exec.signal, resolved.maxDesignBytes)
      let parsed: unknown
      try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
      } catch (error: unknown) {
        throw new Error(`invalid UTF-8 JSON in ${target.displayPath}: ${String(error)}`)
      }
      ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
      const validation = validateGameDesign(parsed)
      return {
        path: target.displayPath,
        valid: validation.valid,
        issues: validation.issues.slice(0, resolved.maxIssues),
        truncatedIssues: Math.max(0, validation.issues.length - resolved.maxIssues),
        summary: validation.summary,
      }
    },
    presentCall: args => ({
      card: 'generic', title: `Validate game design ${args.file_path}`, kind: 'read', locations: [{ path: args.file_path }],
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'game_playtest_read',
    description: 'Read and validate one browser playtest record, including player judgment, state, logs, and performance.',
    parameters: {
      file_path: {
        type: 'string',
        description: 'Evidence JSON path. Defaults to evidence/playtests/latest.json.',
      },
    },
    output: {
      schema: EVIDENCE_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (!exec.agent) throw new Error('game_playtest_read requires an owning agent session')
      const filePath = args.file_path ?? 'evidence/playtests/latest.json'
      if (filePath.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const cwd = exec.agent.session.header.cwd
      const target = await ctx.fs.resolve(filePath, { ...cwd === undefined ? {} : { cwd }, signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (info === undefined) throw new Error(`playtest evidence not found: ${target.displayPath}`)
      if (info.type !== 'file') throw new Error(`playtest evidence is not a regular file: ${target.displayPath}`)
      const bytes = await ctx.fs.readBytes(target, exec.signal, resolved.maxEvidenceBytes)
      let value: unknown
      try {
        value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
      } catch (error: unknown) {
        throw new Error(`invalid UTF-8 JSON in ${target.displayPath}: ${String(error)}`)
      }
      const evidence = parsePlaytestEvidenceRecord(value)
      if (evidence === undefined) throw new Error(`invalid version-1 playtest evidence: ${target.displayPath}`)
      ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
      return {
        path: target.displayPath,
        id: evidence.id,
        createdAt: evidence.createdAt,
        adapter: evidence.adapter,
        generation: evidence.generation,
        previewUrl: evidence.previewUrl,
        startedAt: evidence.startedAt,
        endedAt: evidence.endedAt,
        durationMs: evidence.endedAt - evidence.startedAt,
        outcome: evidence.outcome,
        ...(evidence.note === undefined ? {} : { note: evidence.note }),
        telemetry: {
          sequence: evidence.telemetry.sequence,
          ...(evidence.telemetry.state?.tick === undefined ? {} : { tick: evidence.telemetry.state.tick }),
          ...(evidence.telemetry.state?.stateHash === undefined ? {} : { stateHash: evidence.telemetry.state.stateHash }),
          ...(evidence.telemetry.state === undefined
            ? {}
            : { snapshotJson: JSON.stringify(evidence.telemetry.state.snapshot) }),
          ...(evidence.telemetry.performance === undefined
            ? {}
            : {
              fps: evidence.telemetry.performance.fps,
              frameTimeMs: evidence.telemetry.performance.frameTimeMs,
              ...(evidence.telemetry.performance.memoryBytes === undefined
                ? {}
                : { memoryBytes: evidence.telemetry.performance.memoryBytes }),
            }),
          logs: evidence.telemetry.logs.map(log => ({
            sequence: log.sequence,
            level: log.level,
            message: log.message,
          })),
        },
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Read game playtest ${args.file_path ?? 'evidence/playtests/latest.json'}`,
      kind: 'read',
      locations: [{ path: args.file_path ?? 'evidence/playtests/latest.json' }],
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'game_capture_read',
    description: 'Read and validate one browser screenshot or recording sidecar and verify its project media file.',
    parameters: {
      file_path: {
        type: 'string',
        description: 'Capture sidecar JSON path. Defaults to evidence/captures/latest.json.',
      },
    },
    output: {
      schema: CAPTURE_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (!exec.agent) throw new Error('game_capture_read requires an owning agent session')
      const filePath = args.file_path ?? 'evidence/captures/latest.json'
      if (filePath.trim().length === 0) throw new Error('file_path must be a non-empty string')
      const cwd = exec.agent.session.header.cwd
      const target = await ctx.fs.resolve(filePath, { ...cwd === undefined ? {} : { cwd }, signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (info === undefined) throw new Error(`game capture sidecar not found: ${target.displayPath}`)
      if (info.type !== 'file') throw new Error(`game capture sidecar is not a regular file: ${target.displayPath}`)
      const bytes = await ctx.fs.readBytes(target, exec.signal, resolved.maxCaptureBytes)
      let value: unknown
      try {
        value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
      } catch (error: unknown) {
        throw new Error(`invalid UTF-8 JSON in ${target.displayPath}: ${String(error)}`)
      }
      const capture = parseGameCaptureEvidenceRecord(value)
      if (capture === undefined) throw new Error(`invalid version-1 game capture sidecar: ${target.displayPath}`)
      const mediaTarget = await ctx.fs.resolve(capture.mediaFile, {
        ...cwd === undefined ? {} : { cwd }, signal: exec.signal,
      })
      const mediaInfo = await ctx.fs.stat(mediaTarget, exec.signal)
      if (mediaInfo === undefined) throw new Error(`game capture media not found: ${mediaTarget.displayPath}`)
      if (mediaInfo.type !== 'file') throw new Error(`game capture media is not a regular file: ${mediaTarget.displayPath}`)
      if (mediaInfo.size !== undefined && mediaInfo.size !== capture.byteLength) {
        throw new Error(`game capture media byte length does not match its sidecar: ${mediaTarget.displayPath}`)
      }
      ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
      ctx.emit('fs/observed', mediaTarget, { kind: 'present', version: mediaInfo.version }, exec)
      return {
        path: target.displayPath,
        id: capture.id,
        createdAt: capture.createdAt,
        adapter: capture.adapter,
        generation: capture.generation,
        previewUrl: capture.previewUrl,
        kind: capture.kind,
        contentType: capture.contentType,
        width: capture.width,
        height: capture.height,
        ...(capture.durationMs === undefined ? {} : { durationMs: capture.durationMs }),
        mediaFile: mediaTarget.displayPath,
        byteLength: capture.byteLength,
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Read game capture ${args.file_path ?? 'evidence/captures/latest.json'}`,
      kind: 'read',
      locations: [{ path: args.file_path ?? 'evidence/captures/latest.json' }],
    }),
  }))
}
