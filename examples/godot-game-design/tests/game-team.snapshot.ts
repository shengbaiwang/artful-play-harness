import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { decompressZstdFrame, scanZstdFrames } from '@deepseek-ai/dsh-session-persistence-jsonl/src/zstd.ts'

type JsonObject = Record<string, unknown>

const dshBin = fileURLToPath(new URL('../../../apps/cli/src/bin.ts', import.meta.url))
const exampleOverlay = fileURLToPath(new URL('../cordis.yml', import.meta.url))
const keylessOverlay = fileURLToPath(new URL('./fixtures/keyless.cordis.yml', import.meta.url))
const mockPlugin = fileURLToPath(new URL('./fixtures/game-design-mock-llm.ts', import.meta.url))
const designPath = fileURLToPath(new URL('../prototype/game-design.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

async function prepare(cwd: string): Promise<void> {
  const profileDir = join(cwd, '.dsh', 'profiles', 'headless', 'godot-game-design-fixtures')
  const evidenceDir = join(cwd, 'evidence', 'playtests')
  await Promise.all([mkdir(profileDir, { recursive: true }), mkdir(evidenceDir, { recursive: true })])
  await Promise.all([
    copyFile(designPath, join(cwd, 'game-design.json')),
    writeFile(join(cwd, 'build.zip'), 'artifact'),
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
      note: 'Jump input dropped.',
      telemetry: { sequence: -1, logs: [] },
    })}\n`),
  ])
}

async function sessionLogs(cwd: string): Promise<string[]> {
  const root = join(cwd, '.dsh', 'sessions')
  const files = (await readdir(root, { recursive: true }))
    .filter(file => file.endsWith('.jsonl') || file.endsWith('.jsonl.zstd'))
  return await Promise.all(files.map(async (file) => {
    const bytes = await readFile(join(root, file))
    if (!file.endsWith('.zstd')) return bytes.toString()
    const scan = scanZstdFrames(bytes)
    if (scan.tornStart !== undefined) throw new Error('Game-team snapshot persisted a torn Zstandard frame.')
    const frames = await Promise.all(scan.frames.map(frame => decompressZstdFrame(bytes.subarray(frame.start, frame.end))))
    return Buffer.concat(frames).toString()
  }))
}

function rows(log: string): JsonObject[] {
  return log.trim().split('\n').map(line => JSON.parse(line) as JsonObject)
}

function stringField(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`Game-team snapshot expected string ${field}.`)
  return value
}

describe('Godot game-team snapshot', () => {
  it('projects an immutable release manifest after the assembled upstream task chain', async () => {
    let projection: unknown
    const result = await runLoaderSmoke({
      label: 'Godot game-release snapshot',
      tempDirPrefix: 'godot-game-release-snapshot-',
      binScript: dshBin,
      configPath: exampleOverlay,
      binArgs: [
        '--profile', 'headless',
        '--patch', exampleOverlay,
        '--patch', keylessOverlay,
        'Prepare the game release after completing its upstream tasks.',
      ],
      tsconfigPath,
      env: {
        DSH_KIMI_MODEL: 'kimi-k3',
        DSH_TELEMETRY_DISABLED: '1',
      },
      prepare,
      inspect: async (cwd) => {
        const manifest = JSON.parse(
          await readFile(join(cwd, 'game-release-1.0.0.json'), 'utf8'),
        ) as JsonObject
        const parsed = (await sessionLogs(cwd)).map(log => rows(log))
        const rootRows = parsed.find((session) => {
          const first = session[0]
          return first?.version === 0 && !('parentSession' in first)
        })
        if (rootRows === undefined) throw new Error('Game-release snapshot did not persist its Lead Session.')
        projection = {
          calledRelease: rootRows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'game_release_prepare'),
          releaseVersion: manifest.releaseVersion,
          artifactPath: ((manifest.artifacts as JsonObject[])[0])?.path,
          evidencePath: ((manifest.evidence as JsonObject[])[0])?.path,
          rollbackRef: (manifest.rollback as JsonObject).ref,
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe(
      'Game release prepared: created; manifest: game-release-1.0.0.json; rollback: refs/tags/0.9.0\n',
    )
    expect(projection).toEqual({
      calledRelease: true,
      releaseVersion: '1.0.0',
      artifactPath: 'build.zip',
      evidencePath: 'evidence/playtests/latest.json',
      rollbackRef: 'refs/tags/0.9.0',
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('projects a model-started raw-idea designer intake from the runnable example', async () => {
    let projection: unknown
    const result = await runLoaderSmoke({
      label: 'Godot game-idea snapshot',
      tempDirPrefix: 'godot-game-idea-snapshot-',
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
      inspect: async (cwd) => {
        const parsed = (await sessionLogs(cwd)).map(log => rows(log))
        const rootRows = parsed.find((session) => {
          const first = session[0]
          return first?.version === 0 && !('parentSession' in first)
        })
        if (rootRows === undefined) throw new Error('Game-idea snapshot did not persist its Lead Session.')
        const latestTask = rootRows.filter(row => row.type === 'team/task').at(-1)
        projection = {
          sessions: parsed.length,
          calledIdeaStart: rootRows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'game_idea_start'),
          memberNames: rootRows.filter(row => row.type === 'team/member')
            .map(row => ((row.data as JsonObject).member as JsonObject).name),
          task: latestTask === undefined ? undefined : (latestTask.data as JsonObject).task,
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe(
      'Game idea intake: created; designer task: task-1; design: game-design.json\n',
    )
    expect(projection).toMatchObject({
      sessions: 2,
      calledIdeaStart: true,
      memberNames: ['game-designer', 'game-designer'],
      task: {
        id: 'task-1',
        subject: 'game-intake/v1: game-design.json',
        status: 'in_progress',
        writeScopes: ['game-design.json', 'design'],
      },
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('projects the model-started role roster and dependency DAG from the runnable example', async () => {
    let projection: unknown
    const result = await runLoaderSmoke({
      label: 'Godot game-team snapshot',
      tempDirPrefix: 'godot-game-team-snapshot-',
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
      inspect: async (cwd) => {
        const logs = await sessionLogs(cwd)
        const parsed = logs.map(log => rows(log))
        const rootRows = parsed.find((session) => {
          const header = session[0]
          return header?.version === 0 && !('parentSession' in header)
        })
        if (rootRows === undefined) throw new Error('Game-team snapshot did not persist its Lead Session.')
        const memberEdges = rootRows.filter(row => row.type === 'team/member')
          .map(row => ((row.data as JsonObject).member as JsonObject))
        const members = Object.values(Object.fromEntries(memberEdges.map(member => [stringField(member.id, 'member id'), member])))
        const memberNames = new Map(members.map(member => [stringField(member.id, 'member id'), stringField(member.name, 'member name')]))
        const taskEdges = rootRows.filter(row => row.type === 'team/task')
          .map(row => ((row.data as JsonObject).task as JsonObject))
        const tasks = Object.values(Object.fromEntries(taskEdges.map(task => [stringField(task.id, 'task id'), task])))
          .sort((left, right) => stringField(left.id, 'task id').localeCompare(stringField(right.id, 'task id')))
        projection = {
          sessions: logs.length,
          calledBootstrap: rootRows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'game_team_start'),
          activeMembers: members.filter(member => member.phase === 'active').map(member => member.name).sort(),
          tasks: tasks.map(task => ({
            id: task.id,
            subject: task.subject,
            status: task.status,
            owner: task.ownerId === undefined ? undefined : memberNames.get(stringField(task.ownerId, 'task owner id')),
            blockedBy: task.blockedBy,
          })),
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Game team started: 5 members; final task: task-5\n')
    expect(projection).toMatchInlineSnapshot(`
      {
        "activeMembers": [
          "art-director",
          "game-designer",
          "gameplay-engineer",
          "qa-playtester",
          "release-integrator",
        ],
        "calledBootstrap": true,
        "sessions": 6,
        "tasks": [
          {
            "blockedBy": [],
            "id": "task-1",
            "owner": "game-designer",
            "status": "in_progress",
            "subject": "game-dev/v1: design and acceptance",
          },
          {
            "blockedBy": [
              "task-1",
            ],
            "id": "task-2",
            "owner": undefined,
            "status": "pending",
            "subject": "game-dev/v1: simulation and gameplay implementation",
          },
          {
            "blockedBy": [
              "task-1",
            ],
            "id": "task-3",
            "owner": undefined,
            "status": "pending",
            "subject": "game-dev/v1: art and presentation integration",
          },
          {
            "blockedBy": [
              "task-2",
              "task-3",
            ],
            "id": "task-4",
            "owner": undefined,
            "status": "pending",
            "subject": "game-dev/v1: automated and browser playtest",
          },
          {
            "blockedBy": [
              "task-4",
            ],
            "id": "task-5",
            "owner": undefined,
            "status": "pending",
            "subject": "game-dev/v1: feedback correction and delivery",
          },
        ],
      }
    `)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('projects model-routed correction and independent re-test tasks', async () => {
    let projection: unknown
    const result = await runLoaderSmoke({
      label: 'Godot feedback-routing snapshot',
      tempDirPrefix: 'godot-feedback-routing-snapshot-',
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
      inspect: async (cwd) => {
        const parsed = (await sessionLogs(cwd)).map(log => rows(log))
        const rootRows = parsed.find((session) => {
          const first = session[0]
          return first?.version === 0 && !('parentSession' in first)
        })
        if (rootRows === undefined) throw new Error('Feedback-routing snapshot did not persist its Lead Session.')
        const latestTasks = Object.values(Object.fromEntries(rootRows
          .filter(row => row.type === 'team/task')
          .map((row) => {
            const task = (row.data as JsonObject).task as JsonObject
            return [stringField(task.id, 'task id'), task]
          })))
        projection = {
          calledRoute: rootRows.some(row => row.type === 'tool/call'
            && (row.data as JsonObject).name === 'game_feedback_route'),
          tasks: latestTasks.filter(task => String(task.subject).startsWith('game-f')).concat(
            latestTasks.filter(task => String(task.subject).startsWith('game-v')),
          ).map(task => ({
            id: task.id,
            subject: task.subject,
            status: task.status,
            blockedBy: task.blockedBy,
          })),
        }
      },
    })

    expect(result.stderr).toBe('')
    expect(result.stdout).toBe('Feedback routed: created; correction: task-6; verification: task-7\n')
    expect(projection).toEqual({
      calledRoute: true,
      tasks: [
        {
          id: 'task-6',
          subject: 'game-fix/v1: 019c1d2e-3f40-7123-8123-123456789abc',
          status: 'in_progress',
          blockedBy: [],
        },
        {
          id: 'task-7',
          subject: 'game-verify/v1: 019c1d2e-3f40-7123-8123-123456789abc',
          status: 'pending',
          blockedBy: ['task-6'],
        },
      ],
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
