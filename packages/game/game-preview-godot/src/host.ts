/** Godot Web export lifecycle and immutable build-file serving. */

import { createReadStream } from 'node:fs'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Logger } from '@deepseek-ai/cordis'
import {
  createGameCaptureEvidenceRecord, createPlaytestEvidenceRecord, parseGameCaptureEvidenceDraft,
  parsePlaytestEvidenceDraft, type GameCaptureEvidenceRecord, type PlaytestEvidenceRecord,
} from '@deepseek-ai/dsh-playtest-evidence'
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  GamePreviewBuildFailureCode, GamePreviewBuildResponse, GamePreviewCaptureResponse, GamePreviewEvidenceResponse,
  GamePreviewProjectInfo,
} from './types.ts'

/** Same-origin endpoint that triggers or joins the current export. */
export const GAME_PREVIEW_BUILD_PATH = '/game-preview/build'
/** URL prefix for immutable published export generations. */
export const GAME_PREVIEW_ASSET_PATH = '/game-preview/assets'
/** Same-origin endpoint that persists one explicit browser playtest. */
export const GAME_PREVIEW_EVIDENCE_PATH = '/game-preview/evidence'
/** Same-origin endpoint that persists an explicitly authorized screen capture. */
export const GAME_PREVIEW_CAPTURE_PATH = '/game-preview/capture'

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

const BUILD_RESPONSE_HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
} as const

const ASSET_RESPONSE_HEADERS = {
  'access-control-allow-origin': '*',
  'cache-control': 'no-store',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
} as const

/** Fully resolved host choices for one game-project process cell. */
export interface GodotPreviewConfig {
  command: string
  preset: string
  exportMode: 'debug' | 'release'
  timeoutMs: number
  graceMs: number
  maxOutputBytes: number
  maxBuilds: number
  bundledExample: boolean
  evidenceDirectory: string
  maxEvidenceBytes: number
  captureDirectory: string
  maxScreenshotBytes: number
  maxRecordingBytes: number
  maxRecordingDurationMs: number
}

interface PublishedBuild {
  directory: string
  files: ReadonlyMap<string, string>
}

interface BuildFailure extends Omit<Extract<GamePreviewBuildResponse, { ok: false }>, 'project'> {
  status: number
}

type PublishedBuildResponse = Omit<Extract<GamePreviewBuildResponse, { ok: true }>, 'captureLimits' | 'project'>

function failure(
  status: number,
  code: GamePreviewBuildFailureCode,
  message: string,
  diagnostics = '',
): BuildFailure {
  return { ok: false, status, code, message, diagnostics }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function asError(error: unknown): Error {
  return new Error(errorText(error), { cause: error })
}

function isSameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  const host = req.headers.host
  if (origin === undefined || host === undefined) return false
  try {
    const parsed = new URL(origin)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.host === host
      && parsed.username === ''
      && parsed.password === ''
  } catch {
    return false
  }
}

async function collectFiles(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix === '' ? entry.name : posix.join(prefix, entry.name)
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) await visit(absolute, relative)
      else if (entry.isFile()) files.set(relative, absolute)
    }
  }
  await visit(root, '')
  return files
}

function outputDiagnostics(handle: SubprocessHandle): string {
  const stdout = handle.collected.stdout?.readFrom(0)
  const stderr = handle.collected.stderr?.readFrom(0)
  const parts: string[] = []
  if (stdout !== undefined && stdout.text.trim() !== '') parts.push(`stdout:\n${stdout.text.trim()}`)
  if (stderr !== undefined && stderr.text.trim() !== '') parts.push(`stderr:\n${stderr.text.trim()}`)
  return parts.join('\n\n')
}

function json(
  res: ServerResponse,
  status: number,
  value: GamePreviewBuildResponse | GamePreviewEvidenceResponse | GamePreviewCaptureResponse | { ok: false; message: string },
): void {
  res.writeHead(status, BUILD_RESPONSE_HEADERS)
  res.end(JSON.stringify(value))
}

/**
 * Own automatic exports and their temporary immutable resource generations.
 * A concurrent request joins the active export; disposal aborts and joins it
 * before removing every generated file.
 */
export class GodotPreviewHost {
  private buildSequence = 0
  private rootPromise: Promise<string> | undefined
  private inFlight: Promise<BuildFailure | PublishedBuildResponse> | undefined
  private activeAbort: AbortController | undefined
  private disposed = false
  private readonly builds = new Map<string, PublishedBuild>()
  private evidenceRootPromise: Promise<string> | undefined
  private evidenceTail: Promise<void> = Promise.resolve()
  private captureRootPromise: Promise<string> | undefined
  private captureTail: Promise<void> = Promise.resolve()
  private readonly project: GamePreviewProjectInfo

  constructor(
    private readonly subprocess: Pick<SubprocessRuntime, 'resolveExecutable' | 'spawn'>,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly projectRoot: string,
    private readonly config: GodotPreviewConfig,
  ) {
    this.project = {
      name: basename(projectRoot),
      path: projectRoot,
      bundledExample: config.bundledExample,
    }
  }

  /**
   * Handle the same-origin build trigger.
   * @param req - browser request whose method and origin are validated.
   * @param res - response receiving the build result.
   */
  async handleBuild(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' })
      res.end()
      return
    }
    if (!isSameOrigin(req)) {
      json(res, 403, { ok: false, message: 'game preview builds require a same-origin browser request' })
      return
    }
    const result = await this.build()
    if (result.ok) {
      json(res, 200, {
        ...result,
        project: this.project,
        captureLimits: {
          maxScreenshotBytes: this.config.maxScreenshotBytes,
          maxRecordingBytes: this.config.maxRecordingBytes,
          maxRecordingDurationMs: this.config.maxRecordingDurationMs,
        },
      })
    }
    else {
      const { status, ...body } = result
      json(res, status, { ...body, project: this.project })
    }
  }

  /**
   * Validate and persist one player-authored judgment with the accepted telemetry summary.
   * @param req - same-origin JSON request bounded by `maxEvidenceBytes`.
   * @param res - response naming the project-relative evidence file.
   */
  async handleEvidence(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' })
      res.end()
      return
    }
    if (!isSameOrigin(req)) {
      json(res, 403, { ok: false, message: 'game preview evidence requires a same-origin browser request' })
      return
    }
    const contentType = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase()
    if (contentType !== 'application/json') {
      json(res, 415, { ok: false, code: 'REQUEST_INVALID', message: 'Playtest evidence must use application/json.' })
      return
    }
    const declaredLength = Number(req.headers['content-length'])
    if (Number.isFinite(declaredLength) && declaredLength > this.config.maxEvidenceBytes) {
      req.resume()
      json(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Playtest evidence exceeds the configured byte limit.' })
      return
    }
    const chunks: Buffer[] = []
    let bytes = 0
    let tooLarge = false
    for await (const raw of req) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array)
      bytes += chunk.byteLength
      if (bytes > this.config.maxEvidenceBytes) tooLarge = true
      else chunks.push(chunk)
    }
    if (tooLarge) {
      json(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Playtest evidence exceeds the configured byte limit.' })
      return
    }
    let value: unknown
    try {
      value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    } catch {
      json(res, 422, { ok: false, code: 'REQUEST_INVALID', message: 'Playtest evidence is not valid JSON.' })
      return
    }
    const draft = parsePlaytestEvidenceDraft(value)
    if (draft === undefined) {
      json(res, 422, { ok: false, code: 'REQUEST_INVALID', message: 'Playtest evidence fields are invalid.' })
      return
    }
    if (this.disposed) {
      json(res, 503, { ok: false, code: 'HOST_ERROR', message: 'The game preview host is stopping.' })
      return
    }
    const generation = this.generationFor(draft.previewUrl)
    if (generation === undefined) {
      json(res, 409, { ok: false, code: 'BUILD_UNKNOWN', message: 'The referenced preview generation is not active.' })
      return
    }
    const record = createPlaytestEvidenceRecord(draft, {
      id: randomUUID(),
      createdAt: Date.now(),
      adapter: 'godot-web',
      generation,
    })
    try {
      const evidenceFile = await this.enqueueEvidence(record)
      json(res, 201, { ok: true, evidenceFile })
    } catch (error) {
      this.logger.warn(asError(error))
      json(res, 500, { ok: false, code: 'SAVE_FAILED', message: 'Playtest evidence could not be saved.' })
    }
  }

  /**
   * Validate and persist one explicitly authorized browser screenshot or recording.
   * @param req - same-origin binary request with bounded capture metadata headers.
   * @param res - response naming the project-relative media and metadata files.
   */
  async handleCapture(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' })
      res.end()
      return
    }
    if (!isSameOrigin(req)) {
      json(res, 403, { ok: false, message: 'game preview capture requires a same-origin browser request' })
      return
    }
    const contentType = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase()
    const durationHeader = req.headers['x-dsh-game-capture-duration-ms']
    const draft = parseGameCaptureEvidenceDraft({
      version: 1,
      previewUrl: req.headers['x-dsh-game-preview-url'],
      kind: req.headers['x-dsh-game-capture-kind'],
      contentType,
      width: Number(req.headers['x-dsh-game-capture-width']),
      height: Number(req.headers['x-dsh-game-capture-height']),
      ...(durationHeader === undefined ? {} : { durationMs: Number(durationHeader) }),
    })
    if (draft === undefined || (draft.durationMs !== undefined && draft.durationMs > this.config.maxRecordingDurationMs)) {
      req.resume()
      json(res, 422, { ok: false, code: 'REQUEST_INVALID', message: 'Game capture metadata is invalid.' })
      return
    }
    if (this.disposed) {
      req.resume()
      json(res, 503, { ok: false, code: 'HOST_ERROR', message: 'The game preview host is stopping.' })
      return
    }
    const generation = this.generationFor(draft.previewUrl)
    if (generation === undefined) {
      req.resume()
      json(res, 409, { ok: false, code: 'BUILD_UNKNOWN', message: 'The referenced preview generation is not active.' })
      return
    }
    const limit = draft.kind === 'screenshot' ? this.config.maxScreenshotBytes : this.config.maxRecordingBytes
    const declaredLength = Number(req.headers['content-length'])
    if (Number.isFinite(declaredLength) && declaredLength > limit) {
      req.resume()
      json(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Game capture exceeds the configured byte limit.' })
      return
    }
    const chunks: Buffer[] = []
    let bytes = 0
    let tooLarge = false
    for await (const raw of req) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array)
      bytes += chunk.byteLength
      if (bytes > limit) tooLarge = true
      else chunks.push(chunk)
    }
    if (tooLarge) {
      json(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Game capture exceeds the configured byte limit.' })
      return
    }
    const body = Buffer.concat(chunks)
    const validSignature = draft.kind === 'screenshot'
      ? body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : body.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    if (!validSignature) {
      json(res, 422, { ok: false, code: 'REQUEST_INVALID', message: 'Game capture bytes do not match the declared media type.' })
      return
    }
    const id = randomUUID()
    const createdAt = Date.now()
    const extension = draft.kind === 'screenshot' ? 'png' : 'webm'
    const stem = `${String(createdAt)}-${id}`
    const mediaFile = posix.join(this.config.captureDirectory.split(/[\\/]/u).join('/'), `${stem}.${extension}`)
    const record = createGameCaptureEvidenceRecord(draft, {
      id,
      createdAt,
      adapter: 'browser-screen-capture',
      generation,
      mediaFile,
      byteLength: body.byteLength,
    })
    try {
      const metadataFile = await this.enqueueCapture(record, body)
      json(res, 201, {
        ok: true,
        kind: record.kind,
        mediaFile: record.mediaFile,
        metadataFile,
        byteLength: record.byteLength,
      })
    } catch (error) {
      this.logger.warn(asError(error))
      json(res, 500, { ok: false, code: 'SAVE_FAILED', message: 'Game capture could not be saved.' })
    }
  }

  /**
   * Serve one published ordinary file; unlisted paths and retired generations are absent.
   * @param req - resource request naming a generation and discovered file.
   * @param res - response receiving headers and optional file bytes.
   */
  async handleAsset(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' })
      res.end()
      return
    }
    /* v8 ignore next -- node:http always sets url on server requests. */
    const pathname = new URL(req.url ?? '/', 'http://x').pathname
    const tail = pathname.slice(GAME_PREVIEW_ASSET_PATH.length + 1)
    const slash = tail.indexOf('/')
    if (slash < 1) {
      res.writeHead(404)
      res.end()
      return
    }
    const generation = tail.slice(0, slash)
    const encodedFile = tail.slice(slash + 1)
    let file: string
    try {
      file = encodedFile.split('/').map(decodeURIComponent).join('/')
    } catch {
      res.writeHead(404)
      res.end()
      return
    }
    const target = this.builds.get(generation)?.files.get(file)
    if (target === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      ...ASSET_RESPONSE_HEADERS,
      'content-type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    await pipeline(createReadStream(target), res)
  }

  /** Abort the current export, await process-tree quiescence, and remove generated builds. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.activeAbort?.abort(new Error('game preview host disposed'))
    await this.evidenceTail
    await this.captureTail
    try {
      await this.inFlight
    } catch (error) {
      this.logger.warn(asError(error))
    }
    let root: string | undefined
    try {
      root = await this.rootPromise
    } catch (error) {
      this.logger.warn(asError(error))
    }
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    this.builds.clear()
  }

  private generationFor(previewUrl: string): string | undefined {
    const prefix = `${GAME_PREVIEW_ASSET_PATH}/`
    const generation = previewUrl.slice(prefix.length, -'/index.html'.length)
    return this.builds.has(generation) ? generation : undefined
  }

  private enqueueEvidence(record: PlaytestEvidenceRecord): Promise<string> {
    const operation = this.evidenceTail.then(() => this.persistEvidence(record))
    this.evidenceTail = operation.then(() => undefined, () => undefined)
    return operation
  }

  private enqueueCapture(record: GameCaptureEvidenceRecord, body: Buffer): Promise<string> {
    const operation = this.captureTail.then(() => this.persistCapture(record, body))
    this.captureTail = operation.then(() => undefined, () => undefined)
    return operation
  }

  private async persistEvidence(record: PlaytestEvidenceRecord): Promise<string> {
    const root = await this.evidenceRoot()
    const basename = `${String(record.createdAt)}-${record.id}.json`
    const serialized = `${JSON.stringify(record, undefined, 2)}\n`
    await writeFile(join(root, basename), serialized, { encoding: 'utf8', flag: 'wx' })
    const temporary = join(root, `.latest-${record.id}.tmp`)
    await writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, join(root, 'latest.json'))
    return posix.join(this.config.evidenceDirectory.split(/[\\/]/u).join('/'), basename)
  }

  private async persistCapture(record: GameCaptureEvidenceRecord, body: Buffer): Promise<string> {
    const root = await this.captureRoot()
    const mediaName = record.mediaFile.slice(record.mediaFile.lastIndexOf('/') + 1)
    const metadataName = `${mediaName.slice(0, mediaName.lastIndexOf('.'))}.json`
    const mediaPath = join(root, mediaName)
    const metadataPath = join(root, metadataName)
    let metadataWritten = false
    try {
      await writeFile(mediaPath, body, { flag: 'wx' })
      const serialized = `${JSON.stringify(record, undefined, 2)}\n`
      await writeFile(metadataPath, serialized, { encoding: 'utf8', flag: 'wx' })
      metadataWritten = true
      const temporary = join(root, `.latest-${record.id}.tmp`)
      await writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' })
      await rename(temporary, join(root, 'latest.json'))
      return posix.join(this.config.captureDirectory.split(/[\\/]/u).join('/'), metadataName)
    } catch (error) {
      if (!metadataWritten) {
        await Promise.allSettled([rm(mediaPath, { force: true }), rm(metadataPath, { force: true })])
      }
      throw error
    }
  }

  private evidenceRoot(): Promise<string> {
    if (this.evidenceRootPromise !== undefined) return this.evidenceRootPromise
    const opening = (async (): Promise<string> => {
      const project = await realpath(this.projectRoot)
      const directory = resolve(project, this.config.evidenceDirectory)
      await mkdir(directory, { recursive: true })
      const canonical = await realpath(directory)
      const child = relative(project, canonical)
      if (child === '' || child.startsWith(`..${sep}`) || child === '..' || isAbsolute(child)) {
        throw new Error('configured playtest evidence directory escapes the game project root')
      }
      return canonical
    })()
    this.evidenceRootPromise = opening
    return opening
  }

  private captureRoot(): Promise<string> {
    if (this.captureRootPromise !== undefined) return this.captureRootPromise
    const opening = (async (): Promise<string> => {
      const project = await realpath(this.projectRoot)
      const directory = resolve(project, this.config.captureDirectory)
      await mkdir(directory, { recursive: true })
      const canonical = await realpath(directory)
      const child = relative(project, canonical)
      if (child === '' || child.startsWith(`..${sep}`) || child === '..' || isAbsolute(child)) {
        throw new Error('configured game capture directory escapes the game project root')
      }
      return canonical
    })()
    this.captureRootPromise = opening
    return opening
  }

  private build(): Promise<BuildFailure | PublishedBuildResponse> {
    if (this.inFlight !== undefined) return this.inFlight
    if (this.disposed) return Promise.resolve(failure(503, 'HOST_ERROR', 'game preview host is stopping'))
    const abort = new AbortController()
    this.activeAbort = abort
    const promise = this.runBuild(abort).finally(() => {
      this.inFlight = undefined
      this.activeAbort = undefined
    })
    this.inFlight = promise
    return promise
  }

  private async runBuild(abort: AbortController): Promise<BuildFailure | PublishedBuildResponse> {
    const timeoutReason = new Error('Godot Web export timed out')
    const timer = setTimeout(() => {
      abort.abort(timeoutReason)
    }, this.config.timeoutMs)
    try {
      try {
        await access(join(this.projectRoot, 'project.godot'))
        await access(join(this.projectRoot, 'export_presets.cfg'))
      } catch (error) {
        return failure(
          422,
          'PROJECT_INVALID',
          'The project root must contain project.godot and export_presets.cfg.',
          errorText(error),
        )
      }

      let executable: string
      try {
        executable = await this.subprocess.resolveExecutable(this.config.command, {}, abort.signal)
      } catch (error) {
        if (abort.signal.reason === timeoutReason) return failure(504, 'EXPORT_TIMEOUT', 'Godot executable lookup timed out.')
        if (this.disposed) throw error
        return failure(503, 'COMMAND_UNAVAILABLE', `Godot executable is unavailable: ${this.config.command}`, errorText(error))
      }

      const generation = String(++this.buildSequence)
      const root = await this.outputRoot()
      const directory = join(root, generation)
      await mkdir(directory)
      const output = join(directory, 'index.html')
      let handle: SubprocessHandle
      try {
        handle = this.subprocess.spawn({
          argv: [
            executable,
            '--headless',
            '--path',
            this.projectRoot,
            this.config.exportMode === 'release' ? '--export-release' : '--export-debug',
            this.config.preset,
            output,
          ],
          cwd: this.projectRoot,
          stdio: {
            stdin: 'ignore',
            stdout: { maxBytes: this.config.maxOutputBytes },
            stderr: { maxBytes: this.config.maxOutputBytes },
          },
          graceMs: this.config.graceMs,
          signal: abort.signal,
        })
      } catch (error) {
        await rm(directory, { recursive: true, force: true })
        return failure(503, 'COMMAND_UNAVAILABLE', 'Godot Web export could not start.', errorText(error))
      }

      let outcome
      try {
        outcome = await handle.done
      } catch (error) {
        await rm(directory, { recursive: true, force: true })
        if (abort.signal.reason === timeoutReason) return failure(504, 'EXPORT_TIMEOUT', 'Godot Web export timed out.', outputDiagnostics(handle))
        if (this.disposed) throw error
        return failure(500, 'HOST_ERROR', 'Godot Web export process failed before producing an exit result.', errorText(error))
      }
      const diagnostics = outputDiagnostics(handle)
      if (this.disposed) throw new Error('game preview host disposed during export')
      if (abort.signal.reason === timeoutReason) {
        await rm(directory, { recursive: true, force: true })
        return failure(504, 'EXPORT_TIMEOUT', 'Godot Web export timed out.', diagnostics)
      }
      if (outcome.exitCode !== 0 || outcome.signal !== null) {
        await rm(directory, { recursive: true, force: true })
        return failure(
          422,
          'EXPORT_FAILED',
          `Godot Web export failed with exit code ${String(outcome.exitCode)} and signal ${outcome.signal ?? 'none'}.`,
          diagnostics,
        )
      }

      let files: Map<string, string>
      try {
        files = await collectFiles(directory)
      } catch (error) {
        await rm(directory, { recursive: true, force: true })
        return failure(500, 'HOST_ERROR', 'Godot Web export files could not be inspected.', errorText(error))
      }
      const hasWasm = [...files.keys()].some(file => extname(file).toLowerCase() === '.wasm')
      const hasPack = [...files.keys()].some(file => extname(file).toLowerCase() === '.pck')
      if (!files.has('index.html') || !hasWasm || !hasPack) {
        await rm(directory, { recursive: true, force: true })
        return failure(
          500,
          'OUTPUT_INVALID',
          'Godot reported success without index.html, a .wasm file, and a .pck file.',
          diagnostics,
        )
      }

      this.builds.set(generation, { directory, files })
      await this.pruneBuilds()
      return {
        ok: true,
        previewUrl: `${GAME_PREVIEW_ASSET_PATH}/${generation}/index.html`,
      }
    } catch (error) {
      if (this.disposed) throw error
      return failure(500, 'HOST_ERROR', 'The Godot Web preview host failed.', errorText(error))
    } finally {
      clearTimeout(timer)
    }
  }

  private outputRoot(): Promise<string> {
    const root = this.rootPromise ?? mkdtemp(join(tmpdir(), 'dsh-godot-preview-'))
    this.rootPromise = root
    return root
  }

  private async pruneBuilds(): Promise<void> {
    while (this.builds.size > this.config.maxBuilds) {
      const oldest = this.builds.entries().next().value as [string, PublishedBuild]
      this.builds.delete(oldest[0])
      try {
        await rm(oldest[1].directory, { recursive: true, force: true })
      } catch (error) {
        /* v8 ignore start -- cleanup failure depends on platform filesystem
        faults after a generation is already retired from the route table. */
        this.logger.warn(error instanceof Error ? error : new Error(String(error)))
        /* v8 ignore stop */
      }
    }
  }
}
