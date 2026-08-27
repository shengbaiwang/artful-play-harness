import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  normalizeSessionSnapshot,
  scrubRequestHeaders,
  type NormalizeContext,
} from '@deepseek-ai/dsh-acp-snapshot'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import {
  decompressZstdFrame,
  scanZstdFrames,
} from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.ts'
import { describe, expect, it } from 'vitest'

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'playtest-evidence-snapshots')
const sessionExpected = join(fixtureDir, 'session.expected.jsonl')
const captureExpected = join(fixtureDir, 'capture-session.expected.jsonl')
const dshBin = fileURLToPath(new URL('../../../apps/cli/src/bin.ts', import.meta.url))
const exampleOverlay = fileURLToPath(new URL('../cordis.yml', import.meta.url))
const keylessOverlay = fileURLToPath(new URL('./fixtures/keyless.cordis.yml', import.meta.url))
const mockPlugin = fileURLToPath(new URL('./fixtures/game-design-mock-llm.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const refreshing = process.env.DSH_SNAPSHOT === 'refresh'

async function prepare(cwd: string): Promise<void> {
  const profileDir = join(cwd, '.dsh', 'profiles', 'headless', 'godot-game-design-fixtures')
  const evidenceDir = join(cwd, 'evidence', 'playtests')
  const captureDir = join(cwd, 'evidence', 'captures')
  await Promise.all([
    mkdir(profileDir, { recursive: true }),
    mkdir(evidenceDir, { recursive: true }),
    mkdir(captureDir, { recursive: true }),
  ])
  await Promise.all([
    copyFile(mockPlugin, join(profileDir, 'game-design-mock-llm.ts')),
    writeFile(join(profileDir, 'package.json'), '{"type":"module"}\n'),
    writeFile(join(evidenceDir, 'latest.json'), `${JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abc',
      createdAt: 30,
      adapter: 'godot-web',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      startedAt: 10,
      endedAt: 20,
      outcome: 'fail',
      note: 'Jump input dropped during the first encounter.',
      telemetry: {
        sequence: 4,
        state: { sequence: 4, tick: 1, stateHash: 'tick:1', snapshot: { tick: 1, generation: 1 } },
        performance: { sequence: 1, fps: 60, frameTimeMs: 16.67 },
        logs: [{ sequence: 3, level: 'info', message: 'advanced to tick 1' }],
      },
    })}\n`),
    writeFile(join(captureDir, 'shot.png'), 'png!'),
    writeFile(join(captureDir, 'latest.json'), `${JSON.stringify({
      version: 1,
      id: '019c1d2e-3f40-7123-8123-123456789abd',
      createdAt: 31,
      adapter: 'browser-screen-capture',
      generation: '1',
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      contentType: 'image/png',
      width: 640,
      height: 360,
      mediaFile: 'evidence/captures/shot.png',
      byteLength: 4,
    })}\n`),
  ])
}

async function persistedSession(cwd: string): Promise<string> {
  const root = join(cwd, '.dsh', 'sessions')
  const files = await readdir(root, { recursive: true })
  const file = files.find(candidate => candidate.endsWith('.jsonl') || candidate.endsWith('.jsonl.zstd'))
  if (file === undefined) throw new Error('Godot playtest snapshot did not persist a Session log.')
  const bytes = await readFile(join(root, file))
  if (!file.endsWith('.zstd')) return bytes.toString()
  const scan = scanZstdFrames(bytes)
  if (scan.tornStart !== undefined) throw new Error('Godot playtest snapshot persisted a torn Zstandard frame.')
  const frames = await Promise.all(
    scan.frames.map(frame => decompressZstdFrame(bytes.subarray(frame.start, frame.end))),
  )
  return Buffer.concat(frames).toString()
}

describe('Godot playtest-evidence snapshot', () => {
  it('logs the model-visible player judgment and browser telemetry through the runnable example', async () => {
    let normalizedSession = ''
    const result = await runLoaderSmoke({
      label: 'Godot playtest-evidence snapshot',
      tempDirPrefix: 'godot-playtest-evidence-snapshot-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Read the latest playtest evidence before responding.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => {
        const session = await persistedSession(cwd)
        const header = JSON.parse(session.slice(0, session.indexOf('\n'))) as { id?: unknown }
        if (typeof header.id !== 'string') throw new Error('Godot playtest snapshot has no Session id.')
        const context: NormalizeContext = { sessionIds: [header.id], cwd }
        normalizedSession = scrubRequestHeaders(normalizeSessionSnapshot(session, context))
        if (refreshing) {
          await mkdir(fixtureDir, { recursive: true })
          await writeFile(sessionExpected, normalizedSession)
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe(
      'Playtest outcome: fail; note: Jump input dropped during the first encounter.; tick: 1\n',
    )
    expect(normalizedSession).toBe(await readFile(sessionExpected, 'utf8'))
    expect(normalizedSession).toContain('"name":"game_playtest_read"')
    expect(normalizedSession).toContain('\\"outcome\\":\\"fail\\"')
    expect(normalizedSession).toContain('\\"tick\\":1')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('logs model-visible capture metadata through the runnable example', async () => {
    let normalizedSession = ''
    const result = await runLoaderSmoke({
      label: 'Godot capture-evidence snapshot',
      tempDirPrefix: 'godot-capture-evidence-snapshot-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Read the latest capture evidence before responding.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => {
        const session = await persistedSession(cwd)
        const header = JSON.parse(session.slice(0, session.indexOf('\n'))) as { id?: unknown }
        if (typeof header.id !== 'string') throw new Error('Godot capture snapshot has no Session id.')
        const context: NormalizeContext = { sessionIds: [header.id], cwd }
        normalizedSession = scrubRequestHeaders(normalizeSessionSnapshot(session, context))
        if (refreshing) {
          await mkdir(fixtureDir, { recursive: true })
          await writeFile(captureExpected, normalizedSession)
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Capture kind: screenshot; dimensions: 640x360\n')
    expect(normalizedSession).toBe(await readFile(captureExpected, 'utf8'))
    expect(normalizedSession).toContain('"name":"game_capture_read"')
    expect(normalizedSession).toContain('\\"kind\\":\\"screenshot\\"')
    expect(normalizedSession).toContain('\\"width\\":640')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
