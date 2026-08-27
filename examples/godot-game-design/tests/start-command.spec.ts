import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { afterEach, describe, expect, it } from 'vitest'

const sourceLauncher = fileURLToPath(new URL('../start.command', import.meta.url))

interface LauncherFixture {
  root: string
  launcher: string
  bundledProject: string
  home: string
  fakeBin: string
  witness: string
}

let fixture: LauncherFixture | undefined

afterEach(async () => {
  if (fixture !== undefined) await rm(fixture.root, { recursive: true, force: true })
  fixture = undefined
})

async function createProject(root: string, name: string, preset = true): Promise<string> {
  const project = join(root, name)
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'project.godot'), '[application]\nconfig/name="Fixture"\n')
  if (preset) await writeFile(join(project, 'export_presets.cfg'), '[preset.0]\nname="Web"\nplatform="Web"\n')
  return await realpath(project)
}

async function createFixture(): Promise<LauncherFixture> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-game-launcher-'))
  const launcherDirectory = join(root, 'examples', 'godot-game-design')
  const launcher = join(launcherDirectory, 'start.command')
  const fakeBin = join(root, 'fake-bin')
  const home = join(root, 'home')
  const witness = join(root, 'launch.txt')
  await Promise.all([
    mkdir(launcherDirectory, { recursive: true }),
    mkdir(fakeBin, { recursive: true }),
    mkdir(join(root, 'node_modules', 'tsx', 'dist', 'esm'), { recursive: true }),
    mkdir(join(root, 'apps', 'web', 'dist'), { recursive: true }),
    mkdir(join(root, 'apps', 'cli', 'src'), { recursive: true }),
  ])
  await Promise.all([
    copyFile(sourceLauncher, launcher),
    writeFile(join(root, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs'), ''),
    writeFile(join(root, 'apps', 'web', 'dist', 'index.html'), ''),
    writeFile(join(root, 'apps', 'cli', 'src', 'bin.ts'), ''),
    writeFile(join(launcherDirectory, 'cordis.yml'), ''),
    writeFile(join(fakeBin, 'node'), [
      '#!/bin/zsh',
      'print -r -- "$PWD" > "$DSH_LAUNCH_WITNESS"',
      'print -r -- "$DSH_GAME_PROJECT_KIND" >> "$DSH_LAUNCH_WITNESS"',
      'print -r -- "$*" >> "$DSH_LAUNCH_WITNESS"',
      '',
    ].join('\n')),
    writeFile(join(fakeBin, 'osascript'), [
      '#!/bin/zsh',
      'if [[ "$*" == *"choose folder"* ]]; then',
      '  print -rn -- "$DSH_TEST_PICKER_PROJECT"',
      'else',
      '  print -rn -- "$DSH_TEST_PICKER_ACTION"',
      'fi',
      '',
    ].join('\n')),
  ])
  await Promise.all([chmod(launcher, 0o755), chmod(join(fakeBin, 'node'), 0o755), chmod(join(fakeBin, 'osascript'), 0o755)])
  const bundledProject = await createProject(launcherDirectory, 'prototype')
  fixture = { root, launcher, bundledProject, home, fakeBin, witness }
  return fixture
}

async function runLauncher(
  current: LauncherFixture,
  overrides: Readonly<Record<string, string | undefined>> = {},
) {
  return await execa('/bin/zsh', [current.launcher], {
    env: {
      ...process.env,
      PATH: `${current.fakeBin}:${process.env.PATH ?? ''}`,
      DSH_HOME: current.home,
      DSH_NO_OPEN: '1',
      DSH_WEB_PORT: '49199',
      DSH_GAME_PROJECT: undefined,
      DSH_GAME_PROJECT_KIND: undefined,
      DSH_LAUNCH_WITNESS: current.witness,
      DSH_TEST_PICKER_ACTION: 'cancel',
      DSH_TEST_PICKER_PROJECT: '',
      ...overrides,
    },
    input: '\n',
    reject: false,
  })
}

async function witness(current: LauncherFixture): Promise<string[]> {
  return (await readFile(current.witness, 'utf8')).trimEnd().split('\n')
}

describe.skipIf(process.platform !== 'darwin')('Godot game macOS launcher', () => {
  it('keeps the explicit project path and records it for the next interactive launch', async () => {
    const current = await createFixture()
    const project = await createProject(join(current.root, 'projects'), 'game alpha')
    const result = await runLauncher(current, { DSH_GAME_PROJECT: project })

    expect(result.exitCode, result.stderr).toBe(0)
    expect((await witness(current)).slice(0, 2)).toEqual([project, 'project'])
    expect(await realpath(join(current.home, 'game-launcher', 'last-project'))).toBe(project)
    expect(result.stdout).toContain(`dsh game launcher: project ${project}`)
  })

  it('chooses another project and can reopen the remembered project', async () => {
    const current = await createFixture()
    const project = await createProject(join(current.root, 'projects'), 'chosen-game')
    const selected = await runLauncher(current, {
      DSH_TEST_PICKER_ACTION: 'choose',
      DSH_TEST_PICKER_PROJECT: project,
    })
    expect(selected.exitCode, selected.stderr).toBe(0)
    expect((await witness(current)).slice(0, 2)).toEqual([project, 'project'])

    await rm(current.witness)
    const reopened = await runLauncher(current, { DSH_TEST_PICKER_ACTION: 'recent' })
    expect(reopened.exitCode, reopened.stderr).toBe(0)
    expect((await witness(current)).slice(0, 2)).toEqual([project, 'project'])
  })

  it('marks the bundled example and treats cancellation as a clean exit', async () => {
    const current = await createFixture()
    const example = await runLauncher(current, { DSH_TEST_PICKER_ACTION: 'example' })
    expect(example.exitCode, example.stderr).toBe(0)
    expect((await witness(current)).slice(0, 2)).toEqual([current.bundledProject, 'bundled-example'])
    expect(example.stdout).toContain('(bundled example)')

    await rm(current.home, { recursive: true, force: true })
    await rm(current.witness)
    const cancelled = await runLauncher(current)
    expect(cancelled.exitCode, cancelled.stderr).toBe(0)
    expect(cancelled.stdout).toContain('project selection cancelled')
    await expect(readFile(current.witness)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a project without the named Web preset before starting Harness', async () => {
    const current = await createFixture()
    const project = await createProject(join(current.root, 'projects'), 'native-only', false)
    const result = await runLauncher(current, { DSH_GAME_PROJECT: project })

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(`no Web preset in ${project}/export_presets.cfg`)
    await expect(readFile(current.witness)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
