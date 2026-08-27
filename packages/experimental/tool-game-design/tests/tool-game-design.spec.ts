import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { CallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as GameDesign from '../src/index.ts'

const SAMPLE_PATH = fileURLToPath(new URL('../../../../examples/godot-game-design/prototype/game-design.json', import.meta.url))
const SAMPLE = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')) as Record<string, unknown>
let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

function resultText(result: { content: { type: string; text?: string }[] }): string {
  return result.content.flatMap(block => block.type === 'text' && block.text !== undefined ? [block.text] : []).join('')
}

describe('game-design validation', () => {
  it('accepts the runnable Godot specification with complete coverage', () => {
    expect(GameDesign.validateGameDesign(SAMPLE)).toEqual({
      valid: true,
      issues: [],
      summary: {
        errors: 0,
        warnings: 0,
        pillars: 2,
        mechanics: 2,
        milestones: 1,
        visualChecks: 2,
        playtests: 2,
        successMetrics: 2,
      },
    })
  })

  it('reports broken references, unsafe evidence, and uncovered design intent', () => {
    const broken = structuredClone(SAMPLE) as {
      coreLoop: Array<Record<string, unknown>>
      mechanics: Array<Record<string, unknown>>
      visualChecks: Array<Record<string, unknown>>
    }
    broken.coreLoop[0]!.mechanicId = 'missing'
    broken.mechanics[1]!.pillarIds = ['missing-pillar']
    broken.visualChecks[0]!.evidenceFile = '../outside.png'
    const validation = GameDesign.validateGameDesign(broken)
    expect(validation.valid).toBe(false)
    expect(validation.issues.map(issue => issue.code)).toEqual(expect.arrayContaining([
      'unknown-mechanic', 'unknown-pillar', 'invalid-evidence-file', 'uncovered-pillar', 'unused-mechanic',
    ]))
  })

  it('rejects every malformed document class with stable diagnostic codes', () => {
    const codes = (value: unknown): string[] => GameDesign.validateGameDesign(value).issues.map(issue => issue.code)
    expect(codes(null)).toEqual(['invalid-root'])
    expect(codes([])).toEqual(['invalid-root'])
    expect(codes('design')).toEqual(['invalid-root'])

    const malformed = structuredClone(SAMPLE) as Record<string, unknown> & {
      game: Record<string, unknown>
      pillars: Array<Record<string, unknown> | null>
      mechanics: Array<Record<string, unknown>>
      milestones: Array<Record<string, unknown>>
      successMetrics: Array<Record<string, unknown>>
    }
    malformed.version = 2
    malformed.game.title = ' '
    malformed.game.audience = 1
    malformed.game.targetExperience = null
    malformed.game.platforms = ['desktop', 'desktop']
    malformed.game.sessionMinutes = { min: 0, max: -1 }
    malformed.pillars.push(null)
    malformed.pillars[1]!.id = 'readable-pressure'
    malformed.pillars[1]!.evidence = []
    malformed.pillars.push({ ...malformed.pillars[0]!, id: 'Bad Id' })
    malformed.mechanics[0]!.failureStates = 'none'
    malformed.mechanics[0]!.verification = ['']
    malformed.milestones[0]!.name = ''
    malformed.milestones[0]!.budgetHours = Number.NaN
    malformed.milestones[0]!.acceptance = [false]
    malformed.successMetrics[0]!.source = 'guess'
    const malformedCodes = codes(malformed)
    expect(malformedCodes).toEqual(expect.arrayContaining([
      'unsupported-version', 'required-string', 'duplicate-value', 'invalid-session-duration',
      'invalid-entry', 'invalid-id', 'duplicate-id', 'required-string-array', 'invalid-budget',
      'invalid-metric-source',
    ]))

    const absent = structuredClone(SAMPLE)
    delete absent.game
    for (const key of ['pillars', 'coreLoop', 'mechanics', 'milestones', 'visualChecks', 'playtests', 'successMetrics']) {
      absent[key] = []
    }
    expect(codes(absent)).toEqual(expect.arrayContaining(['required-object', 'required-collection']))
  })

  it.each([
    ['', 'invalid-evidence-file'],
    ['/tmp/evidence.png', 'invalid-evidence-file'],
    ['evidence/../outside.png', 'invalid-evidence-file'],
    ['evidence/result.txt', 'invalid-evidence-file'],
  ])('rejects unsafe visual evidence path %j', (evidenceFile, expectedCode) => {
    const value = structuredClone(SAMPLE) as { visualChecks: Array<Record<string, unknown>> }
    value.visualChecks[0]!.evidenceFile = evidenceFile
    expect(GameDesign.validateGameDesign(value).issues.map(issue => issue.code)).toContain(expectedCode)
  })

  it.each([
    null,
    { min: '1', max: 2 },
    { min: Number.POSITIVE_INFINITY, max: 2 },
    { min: 1, max: '2' },
    { min: 1, max: Number.POSITIVE_INFINITY },
    { min: 3, max: 2 },
  ])('rejects invalid session duration %j', (sessionMinutes) => {
    const value = structuredClone(SAMPLE) as { game: Record<string, unknown> }
    value.game.sessionMinutes = sessionMinutes
    expect(GameDesign.validateGameDesign(value).issues.map(issue => issue.code)).toContain('invalid-session-duration')
  })

  it.each([undefined, 'many', Number.POSITIVE_INFINITY, 0])('rejects invalid milestone budget %j', (budgetHours) => {
    const value = structuredClone(SAMPLE) as { milestones: Array<Record<string, unknown>> }
    value.milestones[0]!.budgetHours = budgetHours
    expect(GameDesign.validateGameDesign(value).issues.map(issue => issue.code)).toContain('invalid-budget')
  })

  it('reads through ctx.fs, emits an observation, and bounds returned diagnostics', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-design-'))
    const filePath = join(root, 'game-design.json')
    await writeFile(filePath, JSON.stringify({ version: 1 }))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, { maxDesignBytes: 4096, maxIssues: 2 })
    let observed = false
    ctx.on('fs/observed', () => { observed = true })
    const agent = { session: Session.create(SessionId('game-design-test')) } as unknown as Agent
    const result = await ctx.tools.execute({
      callId: CallId('validate-game-design'),
      name: 'game_design_validate',
      arguments: { file_path: filePath },
      signal: new AbortController().signal,
      agent,
    })
    expect(result.isError).toBe(false)
    expect(observed).toBe(true)
    const value = JSON.parse(resultText(result)) as { valid: boolean; issues: unknown[]; truncatedIssues: number }
    expect(value.valid).toBe(false)
    expect(value.issues).toHaveLength(2)
    expect(value.truncatedIssues).toBeGreaterThan(0)
    expect(ctx.tools.executionMode({
      callId: CallId('validate-mode'), name: 'game_design_validate', arguments: { file_path: filePath },
      signal: new AbortController().signal, agent,
    })).toEqual({ kind: 'parallel' })
    expect(ctx.tools.get('game_design_validate')?.presentCall?.({ file_path: 'game-design.json' })).toEqual({
      card: 'generic', title: 'Validate game design game-design.json', kind: 'read', locations: [{ path: 'game-design.json' }],
    })
  })

  it('returns actionable failures for caller, path, target, and JSON errors', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-design-errors-'))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, { maxDesignBytes: 4096, maxIssues: 20 })
    const signal = new AbortController().signal
    const call = (id: string, file_path: string, agent?: Agent) => ctx.tools.execute({
      callId: CallId(id), name: 'game_design_validate', arguments: { file_path }, signal,
      ...agent === undefined ? {} : { agent },
    })
    const text = async (id: string, filePath: string, agent?: Agent) => resultText(await call(id, filePath, agent))
    const agent = { session: { header: { cwd: root } } } as unknown as Agent
    expect(await text('no-agent', 'x.json')).toContain('requires an owning agent session')
    expect(await text('blank-path', '  ', agent)).toContain('file_path must be a non-empty string')
    expect(await text('missing-path', 'missing.json', agent)).toContain('game design not found')
    expect(await text('directory-path', '.', agent)).toContain('game design is not a regular file')
    await writeFile(join(root, 'broken.json'), '{')
    expect(await text('broken-json', 'broken.json', agent)).toContain('invalid UTF-8 JSON')
  })

  it('reads the latest validated browser playtest as model-facing evidence', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-playtest-'))
    await writeFile(join(root, 'latest.json'), JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      startedAt: 10,
      endedAt: 20,
      outcome: 'fail',
      note: 'jump input dropped',
      telemetry: {
        sequence: 3,
        state: { sequence: 1, tick: 4, stateHash: 'tick:4', snapshot: { score: 9 } },
        performance: { sequence: 2, fps: 58, frameTimeMs: 17.2, memoryBytes: 2_048 },
        logs: [{ sequence: 3, level: 'warn', message: 'input missed' }],
      },
    }))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, { maxDesignBytes: 4_096, maxIssues: 20, maxEvidenceBytes: 4_096 })
    let observed = false
    ctx.on('fs/observed', () => { observed = true })
    const agent = { session: Session.create(SessionId('game-playtest-test')) } as unknown as Agent
    const result = await ctx.tools.execute({
      callId: CallId('read-game-playtest'),
      name: 'game_playtest_read',
      arguments: { file_path: 'latest.json' },
      signal: new AbortController().signal,
      agent,
    })
    expect(result.isError).toBe(false)
    expect(observed).toBe(true)
    const parsedResult: unknown = JSON.parse(resultText(result))
    expect(parsedResult).toEqual({
      path: join(root, 'latest.json'),
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      startedAt: 10,
      endedAt: 20,
      durationMs: 10,
      outcome: 'fail',
      note: 'jump input dropped',
      telemetry: {
        sequence: 3,
        tick: 4,
        stateHash: 'tick:4',
        snapshotJson: '{"score":9}',
        fps: 58,
        frameTimeMs: 17.2,
        memoryBytes: 2_048,
        logs: [{ sequence: 3, level: 'warn', message: 'input missed' }],
      },
    })
    await mkdir(join(root, 'evidence', 'playtests'), { recursive: true })
    await writeFile(join(root, 'evidence', 'playtests', 'latest.json'), JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abd',
      createdAt: 31,
      adapter: 'godot-web',
      generation: '2',
      previewUrl: '/game-preview/assets/2/index.html',
      startedAt: 21,
      endedAt: 21,
      outcome: 'pass',
      telemetry: { sequence: -1, logs: [] },
    }))
    const minimal = await ctx.tools.execute({
      callId: CallId('read-minimal-game-playtest'),
      name: 'game_playtest_read',
      arguments: {},
      signal: new AbortController().signal,
      agent,
    })
    const parsedMinimal: unknown = JSON.parse(resultText(minimal))
    expect(parsedMinimal).toMatchObject({
      outcome: 'pass',
      durationMs: 0,
      telemetry: { sequence: -1, logs: [] },
    })
    expect(parsedMinimal).not.toHaveProperty('note')
    expect(parsedMinimal).not.toHaveProperty('telemetry.snapshotJson')
    expect(parsedMinimal).not.toHaveProperty('telemetry.fps')
    await writeFile(join(root, 'performance.json'), JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abe',
      createdAt: 32,
      adapter: 'godot-web',
      generation: '3',
      previewUrl: '/game-preview/assets/3/index.html',
      startedAt: 22,
      endedAt: 23,
      outcome: 'mixed',
      telemetry: {
        sequence: 1,
        performance: { sequence: 1, fps: 60, frameTimeMs: 16.67 },
        logs: [],
      },
    }))
    const performance = await ctx.tools.execute({
      callId: CallId('read-performance-game-playtest'),
      name: 'game_playtest_read',
      arguments: { file_path: 'performance.json' },
      signal: new AbortController().signal,
      agent,
    })
    const parsedPerformance: unknown = JSON.parse(resultText(performance))
    expect(parsedPerformance).toHaveProperty('telemetry', {
      sequence: 1,
      fps: 60,
      frameTimeMs: 16.67,
      logs: [],
    })
    expect(ctx.tools.executionMode({
      callId: CallId('read-game-playtest-mode'),
      name: 'game_playtest_read',
      arguments: {},
      signal: new AbortController().signal,
      agent,
    })).toEqual({ kind: 'parallel' })
    expect(ctx.tools.get('game_playtest_read')?.presentCall?.({})).toEqual({
      card: 'generic',
      title: 'Read game playtest evidence/playtests/latest.json',
      kind: 'read',
      locations: [{ path: 'evidence/playtests/latest.json' }],
    })
  })

  it('rejects invalid playtest callers, paths, targets, JSON, and records', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-playtest-errors-'))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, { maxDesignBytes: 4_096, maxIssues: 20, maxEvidenceBytes: 4_096 })
    const signal = new AbortController().signal
    const agent = { session: { header: { cwd: root } } } as unknown as Agent
    const read = async (id: string, file_path: string | undefined, owner?: Agent): Promise<string> => {
      const result = await ctx.tools.execute({
        callId: CallId(id),
        name: 'game_playtest_read',
        arguments: { ...file_path === undefined ? {} : { file_path } },
        signal,
        ...owner === undefined ? {} : { agent: owner },
      })
      return resultText(result)
    }
    expect(await read('playtest-no-agent', 'x.json')).toContain('requires an owning agent session')
    expect(await read('playtest-blank', ' ', agent)).toContain('file_path must be a non-empty string')
    expect(await read('playtest-missing', undefined, agent)).toContain('playtest evidence not found')
    expect(await read('playtest-directory', '.', agent)).toContain('playtest evidence is not a regular file')
    await writeFile(join(root, 'broken.json'), '{')
    expect(await read('playtest-broken', 'broken.json', agent)).toContain('invalid UTF-8 JSON')
    await writeFile(join(root, 'invalid.json'), '{}')
    expect(await read('playtest-invalid', 'invalid.json', agent)).toContain('invalid version-1 playtest evidence')
  })

  it('reads capture sidecars, verifies media files, and exposes screenshot and video metadata', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-capture-'))
    const captureDir = join(root, 'evidence', 'captures')
    await mkdir(captureDir, { recursive: true })
    const screenshotBytes = Buffer.from('png!')
    await writeFile(join(captureDir, 'shot.png'), screenshotBytes)
    await writeFile(join(captureDir, 'latest.json'), JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      contentType: 'image/png',
      width: 640,
      height: 360,
      mediaFile: 'evidence/captures/shot.png',
      byteLength: screenshotBytes.byteLength,
    }))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, {
      maxDesignBytes: 4_096, maxIssues: 20, maxEvidenceBytes: 4_096, maxCaptureBytes: 4_096,
    })
    const observed: string[] = []
    ctx.on('fs/observed', (target) => { observed.push(target.displayPath) })
    const agent = { session: Session.create(SessionId('game-capture-test')) } as unknown as Agent
    const screenshot = await ctx.tools.execute({
      callId: CallId('read-game-screenshot'),
      name: 'game_capture_read',
      arguments: {},
      signal: new AbortController().signal,
      agent,
    })
    expect(JSON.parse(resultText(screenshot))).toEqual({
      path: join(captureDir, 'latest.json'),
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      contentType: 'image/png',
      width: 640,
      height: 360,
      mediaFile: join(captureDir, 'shot.png'),
      byteLength: screenshotBytes.byteLength,
    })
    expect(observed).toEqual([join(captureDir, 'latest.json'), join(captureDir, 'shot.png')])

    const videoBytes = Buffer.from('webm!')
    await writeFile(join(captureDir, 'run.webm'), videoBytes)
    await writeFile(join(captureDir, 'run.json'), JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abd',
      createdAt: 31,
      adapter: 'browser-screen-capture',
      generation: '2',
      previewUrl: '/game-preview/assets/2/index.html',
      kind: 'video',
      contentType: 'video/webm',
      width: 1_280,
      height: 720,
      durationMs: 2_500,
      mediaFile: 'evidence/captures/run.webm',
      byteLength: videoBytes.byteLength,
    }))
    const video = await ctx.tools.execute({
      callId: CallId('read-game-video'),
      name: 'game_capture_read',
      arguments: { file_path: 'evidence/captures/run.json' },
      signal: new AbortController().signal,
      agent,
    })
    expect(JSON.parse(resultText(video))).toMatchObject({
      kind: 'video', contentType: 'video/webm', durationMs: 2_500, mediaFile: join(captureDir, 'run.webm'),
    })
    expect(ctx.tools.executionMode({
      callId: CallId('read-game-capture-mode'),
      name: 'game_capture_read',
      arguments: {},
      signal: new AbortController().signal,
      agent,
    })).toEqual({ kind: 'parallel' })
    expect(ctx.tools.get('game_capture_read')?.presentCall?.({})).toEqual({
      card: 'generic',
      title: 'Read game capture evidence/captures/latest.json',
      kind: 'read',
      locations: [{ path: 'evidence/captures/latest.json' }],
    })
  })

  it('rejects invalid capture callers, sidecars, media targets, and byte counts', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-capture-errors-'))
    const ctx = new Context()
    context = ctx
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(GameDesign, {
      maxDesignBytes: 4_096, maxIssues: 20, maxEvidenceBytes: 4_096, maxCaptureBytes: 4_096,
    })
    const signal = new AbortController().signal
    const agent = { session: { header: { cwd: root } } } as unknown as Agent
    const read = async (id: string, filePath: string | undefined, owner?: Agent): Promise<string> => {
      const result = await ctx.tools.execute({
        callId: CallId(id),
        name: 'game_capture_read',
        arguments: { ...filePath === undefined ? {} : { file_path: filePath } },
        signal,
        ...owner === undefined ? {} : { agent: owner },
      })
      return resultText(result)
    }
    expect(await read('capture-no-agent', 'x.json')).toContain('requires an owning agent session')
    expect(await read('capture-blank', ' ', agent)).toContain('file_path must be a non-empty string')
    expect(await read('capture-missing', undefined, agent)).toContain('game capture sidecar not found')
    expect(await read('capture-directory', '.', agent)).toContain('game capture sidecar is not a regular file')
    await writeFile(join(root, 'broken.json'), '{')
    expect(await read('capture-broken', 'broken.json', agent)).toContain('invalid UTF-8 JSON')
    await writeFile(join(root, 'invalid.json'), '{}')
    expect(await read('capture-invalid', 'invalid.json', agent)).toContain('invalid version-1 game capture sidecar')

    const sidecar = (mediaFile: string, byteLength = 4) => ({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'browser-screen-capture',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      contentType: 'image/png',
      width: 1,
      height: 1,
      mediaFile,
      byteLength,
    })
    await writeFile(join(root, 'missing-media.json'), JSON.stringify(sidecar('missing.png')))
    expect(await read('capture-media-missing', 'missing-media.json', agent)).toContain('game capture media not found')
    await mkdir(join(root, 'folder.png'))
    await writeFile(join(root, 'directory-media.json'), JSON.stringify(sidecar('folder.png')))
    expect(await read('capture-media-directory', 'directory-media.json', agent)).toContain('game capture media is not a regular file')
    await writeFile(join(root, 'wrong.png'), 'x')
    await writeFile(join(root, 'wrong-size.json'), JSON.stringify(sidecar('wrong.png')))
    expect(await read('capture-media-size', 'wrong-size.json', agent)).toContain('byte length does not match')
  })
})
