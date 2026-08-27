import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { afterEach, describe, expect, it } from 'vitest'
import { initProfile, PROFILE_TEMPLATES } from '@deepseek-ai/dsh-app-boot'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { decompressZstdFrame, scanZstdFrames } from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.ts'

const dshBin = fileURLToPath(new URL('../../../apps/cli/src/bin.ts', import.meta.url))
const platformOverlay = fileURLToPath(new URL('../cordis.yml', import.meta.url))
const isolationOverlay = fileURLToPath(new URL('./fixtures/project-isolation.cordis.yml', import.meta.url))
const mockPlugin = fileURLToPath(new URL('./fixtures/project-isolation-mock-llm.ts', import.meta.url))
const mcpFixture = fileURLToPath(new URL('./fixtures/project-isolation-mcp.ts', import.meta.url))
const designPath = fileURLToPath(new URL('../prototype/game-design.json', import.meta.url))
const projectFile = fileURLToPath(new URL('../prototype/project.godot', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function createProject(parent: string, directory: string, title: string): Promise<string> {
  const project = join(parent, directory)
  await mkdir(project, { recursive: true })
  const design = JSON.parse(await readFile(designPath, 'utf8')) as { game: { title: string } }
  design.game.title = title
  await Promise.all([
    writeFile(join(project, 'game-design.json'), JSON.stringify(design, undefined, 2) + '\n'),
    copyFile(projectFile, join(project, 'project.godot')),
  ])
  return await realpath(project)
}

async function persistedSessionText(home: string): Promise<string> {
  const sessionRoot = join(home, 'sessions')
  const files = await readdir(sessionRoot, { recursive: true })
  const chunks: Buffer[] = []
  for (const file of files) {
    if (!file.endsWith('.jsonl') && !file.endsWith('.jsonl.zstd')) continue
    const bytes = await readFile(join(sessionRoot, file))
    if (!file.endsWith('.zstd')) {
      chunks.push(bytes)
      continue
    }
    const scan = scanZstdFrames(bytes)
    if (scan.tornStart !== undefined) throw new Error(`torn Session frame in ${file}`)
    chunks.push(...await Promise.all(
      scan.frames.map(frame => decompressZstdFrame(bytes.subarray(frame.start, frame.end))),
    ))
  }
  return Buffer.concat(chunks).toString()
}

function launchProject(project: string, home: string) {
  const launch = resolveExampleLaunch({
    srcBin: dshBin,
    configArgs: [
      '--profile', 'headless',
      '--patch', platformOverlay,
      '--patch', isolationOverlay,
      'Validate this game project and report its MCP identity.',
    ],
    tsconfigPath,
    env: {
      DSH_HOME: home,
      DSH_AGENTS_HOME: join(home, '.agents'),
      DSH_GAME_PROJECT_MCP_FIXTURE: mcpFixture,
      DSH_TELEMETRY_DISABLED: '1',
    },
  })
  return execa(launch.command, launch.args, {
    cwd: project,
    env: launch.env,
    input: '',
    timeout: 30_000,
    killSignal: 'SIGKILL',
    reject: false,
  })
}

describe('Godot game platform project isolation', () => {
  it('runs two projects concurrently without crossing design, MCP, or Session roots', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-game-platform-'))
    const home = join(root, 'shared-dsh-home')
    const profile = join(home, 'profiles', 'headless')
    initProfile(profile, PROFILE_TEMPLATES.headless!)
    const fixtureDir = join(profile, 'godot-game-design-fixtures')
    await mkdir(fixtureDir, { recursive: true })
    await Promise.all([
      copyFile(mockPlugin, join(fixtureDir, 'project-isolation-mock-llm.ts')),
      writeFile(join(fixtureDir, 'package.json'), '{"type":"module"}\n'),
    ])
    const [projectA, projectB] = await Promise.all([
      createProject(root, 'game-alpha', 'Game Alpha'),
      createProject(root, 'game-beta', 'Game Beta'),
    ])

    const [alpha, beta] = await Promise.all([
      launchProject(projectA, home),
      launchProject(projectB, home),
    ])

    expect(alpha.exitCode, alpha.stderr).toBe(0)
    expect(beta.exitCode, beta.stderr).toBe(0)
    expect(JSON.parse(alpha.stdout) as unknown).toEqual({ valid: true, cwd: projectA, title: 'Game Alpha' })
    expect(JSON.parse(beta.stdout) as unknown).toEqual({ valid: true, cwd: projectB, title: 'Game Beta' })
    const persisted = await persistedSessionText(home)
    expect(persisted).toContain(JSON.stringify(projectA))
    expect(persisted).toContain(JSON.stringify(projectB))
  }, 45_000)
})
