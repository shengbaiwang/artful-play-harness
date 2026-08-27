import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type {
  SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GAME_PREVIEW_ASSET_PATH, GAME_PREVIEW_BUILD_PATH, GAME_PREVIEW_CAPTURE_PATH,
  GAME_PREVIEW_EVIDENCE_PATH, GodotPreviewHost,
  type GodotPreviewConfig,
} from '../src/host.ts'

type Mode = 'success' | 'exit' | 'missing-output' | 'missing-dir' | 'spawn-throw' | 'done-reject' | 'hang' | 'hang-reject'

const BASE_CONFIG: GodotPreviewConfig = {
  command: 'godot-test',
  preset: 'Web',
  exportMode: 'release',
  timeoutMs: 5_000,
  graceMs: 100,
  maxOutputBytes: 4_096,
  maxBuilds: 2,
  bundledExample: false,
  evidenceDirectory: 'evidence/playtests',
  maxEvidenceBytes: 131_072,
  captureDirectory: 'evidence/captures',
  maxScreenshotBytes: 8_388_608,
  maxRecordingBytes: 67_108_864,
  maxRecordingDurationMs: 300_000,
}

class FakeSubprocess {
  readonly specs: SubprocessSpawnSpec[] = []
  resolveCalls = 0
  resolveError: unknown
  hangResolve = false
  modes: Mode[] = []
  delayMs = 0

  async resolveExecutable(command: string, _env?: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<string> {
    this.resolveCalls += 1
    if (this.resolveError !== undefined) throw this.resolveError
    if (this.hangResolve) {
      return await new Promise<string>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
        }, { once: true })
      })
    }
    if (signal?.aborted === true) throw signal.reason
    return `/fake/${command}`
  }

  spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.specs.push(spec)
    const mode = this.modes.shift() ?? 'success'
    if (mode === 'spawn-throw') throw new Error('spawn refused')
    const output = spec.argv.at(-1)!
    const stdout = mode === 'exit' ? 'export log' : ''
    const stderr = mode === 'exit' ? 'template missing' : ''
    const done = mode === 'hang' || mode === 'hang-reject'
      ? new Promise<SubprocessOutcome>((resolve, reject) => {
        spec.signal?.addEventListener('abort', () => {
          if (mode === 'hang-reject') reject(new Error('aborted transport'))
          else resolve({ exitCode: null, signal: 'SIGTERM' })
        }, { once: true })
      })
      : (async (): Promise<SubprocessOutcome> => {
        if (this.delayMs > 0) await new Promise(resolve => setTimeout(resolve, this.delayMs))
        if (mode === 'done-reject') throw new Error('transport failed')
        if (mode === 'exit') return { exitCode: 2, signal: null }
        await writeFile(output, '<!doctype html><title>Godot fixture</title>')
        await writeFile(output.replace(/\.html$/, '.js'), 'window.fixture = true')
        if (mode !== 'missing-output') {
          await writeFile(output.replace(/\.html$/, '.wasm'), 'wasm')
          await writeFile(output.replace(/\.html$/, '.pck'), 'pack')
        }
        if (mode === 'missing-dir') {
          await rm(dirname(output), { recursive: true, force: true })
          return { exitCode: 0, signal: null }
        }
        await mkdir(join(dirname(output), 'nested'))
        await writeFile(join(dirname(output), 'nested', 'data.bin'), 'nested')
        if (process.platform !== 'win32') {
          await symlink(join(dirname(output), 'index.pck'), join(dirname(output), 'pack-link'))
        }
        return { exitCode: 0, signal: null }
      })()
    const reader = (text: string) => ({
      readFrom: () => ({ text, nextOffset: Buffer.byteLength(text), lossy: false }),
    })
    return {
      pid: 123,
      stdin: undefined,
      stdout: undefined,
      stderr: undefined,
      collected: { stdout: reader(stdout), stderr: reader(stderr) },
      done,
      terminate: vi.fn(),
      waitForExit: vi.fn(async () => true),
    }
  }
}

let projectRoot: string | undefined
let host: GodotPreviewHost | undefined
let server: Server | undefined

async function closeServer(): Promise<void> {
  if (server === undefined) return
  const current = server
  const closed = new Promise<void>((resolve) => {
    current.close(() => { resolve() })
  })
  current.closeAllConnections()
  await closed
  server = undefined
}

afterEach(async () => {
  await host?.dispose()
  host = undefined
  await closeServer()
  if (projectRoot !== undefined) await rm(projectRoot, { recursive: true, force: true })
  projectRoot = undefined
})

async function makeProject(withPreset = true): Promise<string> {
  projectRoot = await mkdtemp(join(tmpdir(), 'dsh-game-preview-test-'))
  await writeFile(join(projectRoot, 'project.godot'), '[application]\n')
  if (withPreset) await writeFile(join(projectRoot, 'export_presets.cfg'), '[preset.0]\n')
  return projectRoot
}

async function serve(subprocess: FakeSubprocess, config: Partial<GodotPreviewConfig> = {}): Promise<string> {
  const logger = { warn: vi.fn() }
  host = new GodotPreviewHost(subprocess, logger, await makeProject(), {
    ...BASE_CONFIG,
    ...config,
  })
  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname
    const handling = pathname === GAME_PREVIEW_BUILD_PATH
      ? host!.handleBuild(req, res)
      : pathname === GAME_PREVIEW_CAPTURE_PATH
        ? host!.handleCapture(req, res)
        : pathname === GAME_PREVIEW_EVIDENCE_PATH
          ? host!.handleEvidence(req, res)
          : pathname === GAME_PREVIEW_ASSET_PATH || pathname.startsWith(`${GAME_PREVIEW_ASSET_PATH}/`)
            ? host!.handleAsset(req, res)
            : Promise.resolve(res.writeHead(404).end())
    Promise.resolve(handling).catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500)
      res.end(String(error))
    })
  })
  await new Promise<void>((resolve) => { server!.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('test server did not bind TCP')
  return `http://127.0.0.1:${String(address.port)}`
}

async function build(origin: string): Promise<Response> {
  return await fetch(`${origin}${GAME_PREVIEW_BUILD_PATH}`, {
    method: 'POST',
    headers: { origin },
  })
}

const EVIDENCE_DRAFT = {
  version: 1,
  previewUrl: '/game-preview/assets/1/index.html',
  startedAt: 10,
  endedAt: 20,
  outcome: 'fail',
  note: 'jump input dropped',
  telemetry: {
    sequence: 3,
    state: { sequence: 1, tick: 4, stateHash: 'tick:4', snapshot: { score: 9 } },
    performance: { sequence: 2, fps: 58, frameTimeMs: 17.2, memoryBytes: 4_096 },
    logs: [{ sequence: 3, level: 'warn', message: 'input missed' }],
  },
} as const

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1])
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1])

async function saveEvidence(origin: string, value: unknown = EVIDENCE_DRAFT): Promise<Response> {
  return await fetch(`${origin}${GAME_PREVIEW_EVIDENCE_PATH}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(value),
  })
}

async function saveCapture(
  origin: string,
  kind: 'screenshot' | 'video' = 'screenshot',
  body: Buffer = kind === 'screenshot' ? PNG : WEBM,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return await fetch(`${origin}${GAME_PREVIEW_CAPTURE_PATH}`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': kind === 'screenshot' ? 'image/png' : 'video/webm',
      'x-dsh-game-preview-url': '/game-preview/assets/1/index.html',
      'x-dsh-game-capture-kind': kind,
      'x-dsh-game-capture-width': '1280',
      'x-dsh-game-capture-height': '720',
      ...(kind === 'video' ? { 'x-dsh-game-capture-duration-ms': '2500' } : {}),
      ...headers,
    },
    body: Uint8Array.from(body).buffer,
  })
}

function directResponse(): { readonly response: ServerResponse; readonly status: () => number | undefined } {
  let code: number | undefined
  const response = {
    writeHead(status: number) {
      code = status
      return response
    },
    end() {},
  } as unknown as ServerResponse
  return { response, status: () => code }
}

describe('GodotPreviewHost', () => {
  it('exports the fixed project root and serves only published ordinary files', async () => {
    const subprocess = new FakeSubprocess()
    const origin = await serve(subprocess, { bundledExample: true })
    expect((await fetch(`${origin}${GAME_PREVIEW_BUILD_PATH}`, { method: 'GET' })).status).toBe(405)
    expect((await fetch(`${origin}${GAME_PREVIEW_BUILD_PATH}`, { method: 'POST' })).status).toBe(403)
    expect((await fetch(`${origin}${GAME_PREVIEW_BUILD_PATH}`, {
      method: 'POST',
      headers: { origin: 'https://other.example' },
    })).status).toBe(403)
    for (const badOrigin of ['not a URL', `ftp://127.0.0.1:${new URL(origin).port}`, `http://user:pass@127.0.0.1:${new URL(origin).port}`]) {
      expect((await fetch(`${origin}${GAME_PREVIEW_BUILD_PATH}`, {
        method: 'POST',
        headers: { origin: badOrigin },
      })).status).toBe(403)
    }

    const response = await build(origin)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      project: {
        name: basename(projectRoot!),
        path: projectRoot,
        bundledExample: true,
      },
      previewUrl: '/game-preview/assets/1/index.html',
      captureLimits: {
        maxScreenshotBytes: BASE_CONFIG.maxScreenshotBytes,
        maxRecordingBytes: BASE_CONFIG.maxRecordingBytes,
        maxRecordingDurationMs: BASE_CONFIG.maxRecordingDurationMs,
      },
    })
    expect(subprocess.specs).toHaveLength(1)
    expect(subprocess.specs[0]).toMatchObject({
      argv: [
        '/fake/godot-test', '--headless', '--path', projectRoot,
        '--export-release', 'Web', expect.stringMatching(/\/1\/index\.html$/),
      ],
      cwd: projectRoot,
      graceMs: 100,
    })

    const html = await fetch(`${origin}/game-preview/assets/1/index.html`)
    expect(html.status).toBe(200)
    expect(html.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(html.headers.get('cross-origin-embedder-policy')).toBe('require-corp')
    expect(await html.text()).toContain('Godot fixture')
    const wasm = await fetch(`${origin}/game-preview/assets/1/index.wasm`)
    expect(wasm.headers.get('content-type')).toBe('application/wasm')
    expect(wasm.headers.get('access-control-allow-origin')).toBe('*')
    expect(await wasm.text()).toBe('wasm')
    expect((await fetch(`${origin}/game-preview/assets/1/nested/data.bin`)).status).toBe(200)
    expect((await fetch(`${origin}/game-preview/assets/1/index.wasm`, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(`${origin}/game-preview/assets/1/missing.pck`)).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets/9/index.html`)).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets/1/%2E%2E/project.godot`)).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets/1/%E0%A4%A`)).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets`, { method: 'GET' })).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets/1/index.html`, { method: 'POST' })).status).toBe(405)
  })

  it('coalesces concurrent exports and retires generations beyond the configured bound', async () => {
    const subprocess = new FakeSubprocess()
    subprocess.delayMs = 20
    const origin = await serve(subprocess, { exportMode: 'debug' })
    const [first, joined] = await Promise.all([build(origin), build(origin)])
    expect(await first.json()).toEqual(await joined.json())
    expect(subprocess.specs).toHaveLength(1)
    await build(origin)
    await build(origin)
    expect(subprocess.specs).toHaveLength(3)
    expect(subprocess.specs[0]?.argv).toContain('--export-debug')
    expect((await fetch(`${origin}/game-preview/assets/1/index.html`)).status).toBe(404)
    expect((await fetch(`${origin}/game-preview/assets/2/index.html`)).status).toBe(200)
    expect((await fetch(`${origin}/game-preview/assets/3/index.html`)).status).toBe(200)
  })

  it('persists one validated player judgment and telemetry summary inside the project', async () => {
    const origin = await serve(new FakeSubprocess())
    expect((await fetch(`${origin}${GAME_PREVIEW_EVIDENCE_PATH}`)).status).toBe(405)
    expect((await fetch(`${origin}${GAME_PREVIEW_EVIDENCE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })).status).toBe(403)
    expect((await fetch(`${origin}${GAME_PREVIEW_EVIDENCE_PATH}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'text/plain' },
      body: '{}',
    })).status).toBe(415)
    expect((await saveEvidence(origin)).status).toBe(409)

    await build(origin)
    expect((await fetch(`${origin}${GAME_PREVIEW_EVIDENCE_PATH}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{',
    })).status).toBe(422)
    expect((await saveEvidence(origin, { ...EVIDENCE_DRAFT, endedAt: 1 })).status).toBe(422)
    const saved = await saveEvidence(origin)
    expect(saved.status).toBe(201)
    const result = await saved.json() as { evidenceFile: string }
    expect(result.evidenceFile).toMatch(/^evidence\/playtests\/[0-9]+-[0-9a-f-]+\.json$/u)
    const record = JSON.parse(await readFile(join(projectRoot!, result.evidenceFile), 'utf8')) as Record<string, unknown>
    expect(record).toMatchObject({
      version: 1,
      adapter: 'godot-web',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      outcome: 'fail',
      note: 'jump input dropped',
      telemetry: EVIDENCE_DRAFT.telemetry,
    })
    expect(JSON.parse(await readFile(join(projectRoot!, 'evidence/playtests/latest.json'), 'utf8')))
      .toEqual(record)
    expect((await saveEvidence(origin)).status).toBe(201)
    await host!.dispose()
    expect((await saveEvidence(origin)).status).toBe(503)
    host = undefined
  })

  it('persists explicit screenshots and recordings with validated project sidecars', async () => {
    const origin = await serve(new FakeSubprocess())
    expect((await fetch(`${origin}${GAME_PREVIEW_CAPTURE_PATH}`)).status).toBe(405)
    expect((await fetch(`${origin}${GAME_PREVIEW_CAPTURE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: PNG,
    })).status).toBe(403)
    expect((await saveCapture(origin)).status).toBe(409)
    await build(origin)

    const screenshot = await saveCapture(origin)
    expect(screenshot.status).toBe(201)
    const screenshotResult = await screenshot.json() as {
      kind: string
      mediaFile: string
      metadataFile: string
      byteLength: number
    }
    expect(screenshotResult).toMatchObject({ kind: 'screenshot', byteLength: PNG.byteLength })
    expect(screenshotResult.mediaFile).toMatch(/^evidence\/captures\/[0-9]+-[0-9a-f-]+\.png$/u)
    expect(screenshotResult.metadataFile).toMatch(/^evidence\/captures\/[0-9]+-[0-9a-f-]+\.json$/u)
    expect(await readFile(join(projectRoot!, screenshotResult.mediaFile))).toEqual(PNG)
    const screenshotRecord = JSON.parse(
      await readFile(join(projectRoot!, screenshotResult.metadataFile), 'utf8'),
    ) as Record<string, unknown>
    expect(screenshotRecord).toMatchObject({
      version: 1,
      adapter: 'browser-screen-capture',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      contentType: 'image/png',
      width: 1_280,
      height: 720,
      mediaFile: screenshotResult.mediaFile,
      byteLength: PNG.byteLength,
    })

    const video = await saveCapture(origin, 'video')
    expect(video.status).toBe(201)
    const videoResult = await video.json() as {
      kind: string
      mediaFile: string
      metadataFile: string
      byteLength: number
    }
    expect(videoResult).toMatchObject({ kind: 'video', byteLength: WEBM.byteLength })
    expect(videoResult.mediaFile.endsWith('.webm')).toBe(true)
    expect(await readFile(join(projectRoot!, videoResult.mediaFile))).toEqual(WEBM)
    const videoRecord = JSON.parse(
      await readFile(join(projectRoot!, videoResult.metadataFile), 'utf8'),
    ) as Record<string, unknown>
    expect(videoRecord).toMatchObject({
      kind: 'video', contentType: 'video/webm', durationMs: 2_500, mediaFile: videoResult.mediaFile,
    })
    expect(JSON.parse(await readFile(join(projectRoot!, 'evidence/captures/latest.json'), 'utf8')))
      .toEqual(videoRecord)
  })

  it('rejects invalid capture metadata, media signatures, and complete request sizes', async () => {
    const origin = await serve(new FakeSubprocess(), {
      maxScreenshotBytes: PNG.byteLength,
      maxRecordingBytes: WEBM.byteLength,
      maxRecordingDurationMs: 3_000,
    })
    await build(origin)
    expect((await saveCapture(origin, 'screenshot', PNG, {
      'content-type': 'image/jpeg',
    })).status).toBe(422)
    expect((await saveCapture(origin, 'screenshot', PNG, {
      'x-dsh-game-capture-width': '0',
    })).status).toBe(422)
    expect((await saveCapture(origin, 'video', WEBM, {
      'x-dsh-game-capture-duration-ms': '3001',
    })).status).toBe(422)
    expect((await saveCapture(origin, 'screenshot', Buffer.from('not png'))).status).toBe(422)
    expect((await saveCapture(origin, 'video', Buffer.from('nope'))).status).toBe(422)
    expect((await saveCapture(origin, 'screenshot', Buffer.concat([PNG, Buffer.from([2])]))).status).toBe(413)
  })

  it('bounds streamed captures and reports capture-directory failures', async () => {
    host = new GodotPreviewHost(new FakeSubprocess(), { warn: vi.fn() }, await makeProject(), {
      ...BASE_CONFIG,
      maxScreenshotBytes: PNG.byteLength,
    })
    const built = directResponse()
    await host.handleBuild({
      method: 'POST', headers: { origin: 'http://fixture.test', host: 'fixture.test' },
    } as IncomingMessage, built.response)
    expect(built.status()).toBe(200)
    const request = {
      method: 'POST',
      headers: {
        origin: 'http://fixture.test',
        host: 'fixture.test',
        'content-type': 'image/png',
        'x-dsh-game-preview-url': '/game-preview/assets/1/index.html',
        'x-dsh-game-capture-kind': 'screenshot',
        'x-dsh-game-capture-width': '1',
        'x-dsh-game-capture-height': '1',
      },
      async * [Symbol.asyncIterator]() {
        yield new Uint8Array(Buffer.concat([PNG, Buffer.from([2])]))
      },
    } as unknown as IncomingMessage
    const streamed = directResponse()
    await host.handleCapture(request, streamed.response)
    expect(streamed.status()).toBe(413)
    await host.dispose()
    host = undefined
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const origin = await serve(new FakeSubprocess(), {
      captureDirectory: 'captures', maxScreenshotBytes: PNG.byteLength,
    })
    await build(origin)
    await writeFile(join(projectRoot!, 'captures'), 'not a directory')
    const failed = await saveCapture(origin)
    expect(failed.status).toBe(500)
    expect(await failed.json()).toMatchObject({ code: 'SAVE_FAILED' })
  })

  it('rejects a capture symlink escape and capture submissions after disposal', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'dsh-game-preview-capture-outside-'))
    try {
      const origin = await serve(new FakeSubprocess())
      await build(origin)
      await mkdir(join(projectRoot!, 'evidence'))
      await symlink(outside, join(projectRoot!, 'evidence', 'captures'))
      expect((await saveCapture(origin)).status).toBe(500)
      await host!.dispose()
      expect((await saveCapture(origin)).status).toBe(503)
      host = undefined
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('cleans partial capture writes but preserves immutable media when only latest publication fails', async () => {
    const origin = await serve(new FakeSubprocess())
    await build(origin)
    expect((await saveCapture(origin)).status).toBe(201)
    const captureRoot = join(projectRoot!, 'evidence/captures')

    await rm(captureRoot, { recursive: true })
    expect((await saveCapture(origin)).status).toBe(500)
    await mkdir(captureRoot)
    expect(await readdir(captureRoot)).toEqual([])

    expect((await saveCapture(origin)).status).toBe(201)
    await rm(join(captureRoot, 'latest.json'))
    await mkdir(join(captureRoot, 'latest.json'))
    expect((await saveCapture(origin)).status).toBe(500)
    const retained = await readdir(captureRoot)
    expect(retained.filter(file => file.endsWith('.png'))).toHaveLength(2)
    expect(retained.filter(file => file.endsWith('.json') && file !== 'latest.json')).toHaveLength(2)
  })

  it('bounds complete evidence bodies and reports project persistence failures', async () => {
    const smallOrigin = await serve(new FakeSubprocess(), { maxEvidenceBytes: 10 })
    expect((await saveEvidence(smallOrigin)).status).toBe(413)
    await host!.dispose()
    host = undefined
    await closeServer()
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const failingOrigin = await serve(new FakeSubprocess(), { evidenceDirectory: 'evidence' })
    await build(failingOrigin)
    await writeFile(join(projectRoot!, 'evidence'), 'not a directory')
    const failed = await saveEvidence(failingOrigin)
    expect(failed.status).toBe(500)
    expect(await failed.json()).toMatchObject({ code: 'SAVE_FAILED' })
  })

  it('bounds streamed evidence without a declared length and rejects a symlink escape', async () => {
    host = new GodotPreviewHost(new FakeSubprocess(), { warn: vi.fn() }, await makeProject(), {
      ...BASE_CONFIG,
      maxEvidenceBytes: 10,
    })
    const request = {
      method: 'POST',
      headers: {
        origin: 'http://fixture.test',
        host: 'fixture.test',
        'content-type': 'application/json',
      },
      async * [Symbol.asyncIterator]() {
        yield new Uint8Array(11)
      },
    } as unknown as IncomingMessage
    const streamed = directResponse()
    await host.handleEvidence(request, streamed.response)
    expect(streamed.status()).toBe(413)
    await host.dispose()
    host = undefined
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const outside = await mkdtemp(join(tmpdir(), 'dsh-game-preview-evidence-outside-'))
    try {
      const origin = await serve(new FakeSubprocess())
      await build(origin)
      await mkdir(join(projectRoot!, 'evidence'))
      await symlink(outside, join(projectRoot!, 'evidence', 'playtests'))
      expect((await saveEvidence(origin)).status).toBe(500)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('reports project, executable, process, and output failures without publishing files', async () => {
    const missingPresetProcess = new FakeSubprocess()
    host = new GodotPreviewHost(missingPresetProcess, { warn: vi.fn() }, await makeProject(false), BASE_CONFIG)
    const routes = createServer((req, res) => { void host!.handleBuild(req, res) })
    server = routes
    await new Promise<void>(resolve => routes.listen(0, '127.0.0.1', resolve))
    const address = routes.address()
    if (address === null || typeof address === 'string') throw new Error('test server did not bind')
    const missingOrigin = `http://127.0.0.1:${String(address.port)}`
    const missing = await build(missingOrigin)
    expect(missing.status).toBe(422)
    expect(await missing.json()).toMatchObject({
      code: 'PROJECT_INVALID',
      project: { name: basename(projectRoot!), path: projectRoot, bundledExample: false },
    })
    await host.dispose()
    host = undefined
    const routesClosed = new Promise<void>((resolve) => {
      routes.close(() => { resolve() })
    })
    routes.closeAllConnections()
    await routesClosed
    server = undefined
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const subprocess = new FakeSubprocess()
    const origin = await serve(subprocess)
    subprocess.resolveError = 'not found'
    expect(await (await build(origin)).json()).toMatchObject({ code: 'COMMAND_UNAVAILABLE' })
    subprocess.resolveError = undefined
    subprocess.modes.push('spawn-throw', 'done-reject', 'exit', 'missing-output', 'missing-dir')
    expect(await (await build(origin)).json()).toMatchObject({ code: 'COMMAND_UNAVAILABLE' })
    expect(await (await build(origin)).json()).toMatchObject({ code: 'HOST_ERROR' })
    const exited = await (await build(origin)).json() as { diagnostics: string }
    expect(exited.diagnostics).toContain('template missing')
    expect(await (await build(origin)).json()).toMatchObject({ code: 'OUTPUT_INVALID' })
    expect(await (await build(origin)).json()).toMatchObject({ code: 'HOST_ERROR' })
    expect((await fetch(`${origin}/game-preview/assets/1/index.html`)).status).toBe(404)
  })

  it('times out a hanging export and joins it during disposal', async () => {
    const subprocess = new FakeSubprocess()
    subprocess.modes.push('hang')
    const origin = await serve(subprocess, { timeoutMs: 10 })
    const response = await build(origin)
    expect(response.status).toBe(504)
    expect(await response.json()).toMatchObject({ code: 'EXPORT_TIMEOUT' })
    await expect(host!.dispose()).resolves.toBeUndefined()
    await expect(host!.dispose()).resolves.toBeUndefined()
    expect(await (await build(origin)).json()).toMatchObject({ code: 'HOST_ERROR' })
    host = undefined
  })

  it('classifies timeout during executable lookup and rejected process settlement', async () => {
    const resolving = new FakeSubprocess()
    resolving.hangResolve = true
    let origin = await serve(resolving, { timeoutMs: 10 })
    expect(await (await build(origin)).json()).toMatchObject({ code: 'EXPORT_TIMEOUT' })
    await host!.dispose()
    host = undefined
    await closeServer()
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const rejecting = new FakeSubprocess()
    rejecting.modes.push('hang-reject')
    origin = await serve(rejecting, { timeoutMs: 10 })
    expect(await (await build(origin)).json()).toMatchObject({ code: 'EXPORT_TIMEOUT' })
  })

  it('aborts and joins an active export before disposal returns', async () => {
    const subprocess = new FakeSubprocess()
    subprocess.modes.push('hang')
    const origin = await serve(subprocess)
    const pending = build(origin)
    await vi.waitFor(() => { expect(subprocess.specs).toHaveLength(1) })
    await host!.dispose()
    host = undefined
    expect((await pending).status).toBe(500)
  })

  it('propagates disposal through executable lookup and rejected process settlement', async () => {
    const resolving = new FakeSubprocess()
    resolving.hangResolve = true
    let origin = await serve(resolving)
    let pending = build(origin)
    await vi.waitFor(() => { expect(resolving.resolveCalls).toBe(1) })
    await host!.dispose()
    host = undefined
    expect((await pending).status).toBe(500)
    await closeServer()
    await rm(projectRoot!, { recursive: true, force: true })
    projectRoot = undefined

    const rejecting = new FakeSubprocess()
    rejecting.modes.push('hang-reject')
    origin = await serve(rejecting)
    pending = build(origin)
    await vi.waitFor(() => { expect(rejecting.specs).toHaveLength(1) })
    await host!.dispose()
    host = undefined
    expect((await pending).status).toBe(500)
  })

  it('turns temporary-directory failure into a host result', async () => {
    const subprocess = new FakeSubprocess()
    const origin = await serve(subprocess)
    const oldTmpdir = process.env.TMPDIR
    const notDirectory = join(projectRoot!, 'not-a-directory')
    await writeFile(notDirectory, 'file')
    process.env.TMPDIR = notDirectory
    try {
      expect(await (await build(origin)).json()).toMatchObject({ code: 'HOST_ERROR' })
    } finally {
      if (oldTmpdir === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = oldTmpdir
    }
  })
})
