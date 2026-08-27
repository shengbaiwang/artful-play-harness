import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import {
  decompressZstdFrame,
  scanZstdFrames,
} from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.ts'

const dshBin = fileURLToPath(new URL('../../../apps/cli/src/bin.ts', import.meta.url))
const designPath = fileURLToPath(new URL('../prototype/game-design.json', import.meta.url))
const exampleOverlay = fileURLToPath(new URL('../cordis.yml', import.meta.url))
const keylessOverlay = fileURLToPath(new URL('./fixtures/keyless.cordis.yml', import.meta.url))
const liveOverlay = fileURLToPath(new URL('./fixtures/live.cordis.yml', import.meta.url))
const mockPlugin = fileURLToPath(new URL('./fixtures/game-design-mock-llm.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

async function prepare(cwd: string): Promise<void> {
  const fixtureDir = join(cwd, '.dsh', 'profiles', 'headless', 'godot-game-design-fixtures')
  const evidenceDir = join(cwd, 'evidence', 'playtests')
  const captureDir = join(cwd, 'evidence', 'captures')
  await Promise.all([
    mkdir(fixtureDir, { recursive: true }),
    mkdir(evidenceDir, { recursive: true }),
    mkdir(captureDir, { recursive: true }),
  ])
  await Promise.all([
    copyFile(designPath, join(cwd, 'game-design.json')),
    copyFile(mockPlugin, join(fixtureDir, 'game-design-mock-llm.ts')),
    writeFile(join(fixtureDir, 'package.json'), '{"type":"module"}\n'),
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

async function sessionText(cwd: string): Promise<string> {
  const root = join(cwd, '.dsh', 'sessions')
  const files = await readdir(root, { recursive: true })
  const sessionFile = files.find(file => file.endsWith('.jsonl') || file.endsWith('.jsonl.zstd'))
  if (sessionFile === undefined) throw new Error('Godot design smoke did not persist a Session log.')
  const bytes = await readFile(join(root, sessionFile))
  if (!sessionFile.endsWith('.zstd')) return bytes.toString()
  const scan = scanZstdFrames(bytes)
  if (scan.tornStart !== undefined) throw new Error('Godot design smoke persisted a torn Zstandard frame.')
  const frames = await Promise.all(scan.frames.map(frame => decompressZstdFrame(bytes.subarray(frame.start, frame.end))))
  return Buffer.concat(frames).toString()
}

describe('Godot game-design Loader composition', () => {
  it('boots the real overlay and validates the runnable design without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot game-design keyless smoke',
      tempDirPrefix: 'godot-game-design-keyless-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Validate the copied game design.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Godot design valid: true\n')
    expect(persisted).toContain('"name":"game_design_validate"')
    expect(persisted).toContain('\\"valid\\":true')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('reads persisted browser feedback through the model-facing tool without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot playtest-evidence keyless smoke',
      tempDirPrefix: 'godot-playtest-evidence-keyless-',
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
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe(
      'Playtest outcome: fail; note: Jump input dropped during the first encounter.; tick: 1\n',
    )
    expect(persisted).toContain('"name":"game_playtest_read"')
    expect(persisted).toContain('\\"outcome\\":\\"fail\\"')
    expect(persisted).toContain('\\"tick\\":1')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('starts the durable game-development Team and task DAG without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot game-team keyless smoke',
      tempDirPrefix: 'godot-game-team-keyless-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Start the game team from the valid game design.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Game team started: 5 members; final task: task-5\n')
    expect(persisted).toContain('"name":"game_team_start"')
    expect(persisted.match(/"type":"team\/member"/gu)).toHaveLength(10)
    expect(persisted.match(/"type":"team\/task"/gu)).toHaveLength(6)
    expect(persisted).toContain('"subject":"game-dev/v1: feedback correction and delivery"')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('starts a durable designer intake from a raw game idea without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot game-idea intake keyless smoke',
      tempDirPrefix: 'godot-game-idea-keyless-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Start a game idea intake for a cooperative garden game.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe(
      'Game idea intake: created; designer task: task-1; design: game-design.json\n',
    )
    expect(persisted).toContain('"name":"game_idea_start"')
    expect(persisted).toContain('"subject":"game-intake/v1: game-design.json"')
    expect(persisted).toContain('"name":"game-designer"')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('reads persisted browser capture metadata and verifies its media without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot capture-evidence keyless smoke',
      tempDirPrefix: 'godot-capture-evidence-keyless-',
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
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Capture kind: screenshot; dimensions: 640x360\n')
    expect(persisted).toContain('"name":"game_capture_read"')
    expect(persisted).toContain('\\"kind\\":\\"screenshot\\"')
    expect(persisted).toContain('\\"width\\":640')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('routes failed browser evidence into correction and re-test tasks without API keys', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot feedback-routing keyless smoke',
      tempDirPrefix: 'godot-feedback-routing-keyless-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Start the game team and route the latest failed feedback.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Feedback routed: created; correction: task-6; verification: task-7\n')
    expect(persisted).toContain('"name":"game_feedback_route"')
    expect(persisted).toContain('"subject":"game-fix/v1: 019c1d2e-3f40-7123-8123-123456789abc"')
    expect(persisted).toContain('"subject":"game-verify/v1: 019c1d2e-3f40-7123-8123-123456789abc"')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})

describe.skipIf(!process.env.MOONSHOT_API_KEY)('Godot game-design with Kimi K3', () => {
  it('records a real validation tool result instead of trusting the model claim', async () => {
    let persisted = ''
    const result = await runLoaderSmoke({
      label: 'Godot game-design Kimi K3 smoke',
      tempDirPrefix: 'godot-game-design-kimi-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', liveOverlay,
        'Call game_design_validate on game-design.json exactly once, then report whether it is valid.',
      ],
      tsconfigPath,
      processTimeoutMs: 120_000,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => { persisted = await sessionText(cwd) },
    })

    expect(result.stdout.trim().length).toBeGreaterThan(0)
    expect(persisted).toContain('"name":"game_design_validate"')
    expect(persisted).toContain('\\"valid\\":true')
  }, 135_000)
})
