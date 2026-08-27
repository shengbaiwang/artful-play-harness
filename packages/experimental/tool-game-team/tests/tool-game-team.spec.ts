import { readFileSync } from 'node:fs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import Commands from '@deepseek-ai/dsh-commands'
import TeamService, { TeamId, TeamTaskId } from '@deepseek-ai/dsh-experimental-agent-team'
import * as ToolAgentTeam from '@deepseek-ai/dsh-experimental-tool-agent-team'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { CallId, LlmError } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SubagentService from '@deepseek-ai/dsh-subagent'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as GameTeam from '../src/index.ts'
import type { Config as GameTeamConfig } from '../src/index.ts'

const SAMPLE_PATH = fileURLToPath(new URL('../../../../examples/godot-game-design/prototype/game-design.json', import.meta.url))
const roots: string[] = []
let context: Context | undefined
let callNumber = 0

function failModel(message: string, code: string): () => never {
  return () => { throw new LlmError(message, code) }
}

class PermissionProbe extends Service {
  readonly sets: Array<{ sessionId: SessionId; preset: string }> = []

  constructor(ctx: Context) {
    super(ctx, 'permissionPresets')
  }

  resolve(preset: string): { sandbox: 'workspace-write'; approval: 'ask' } {
    if (preset !== 'workspace-write') throw new Error(`unknown preset ${preset}`)
    return { sandbox: 'workspace-write', approval: 'ask' }
  }

  set(session: Session, preset: string): void {
    this.sets.push({ sessionId: session.id, preset })
  }
}

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function resultText(result: { content: { type: string; text?: string }[] }): string {
  return result.content.flatMap(block => block.type === 'text' && block.text !== undefined ? [block.text] : []).join('')
}

function execute(ctx: Context, lead: Agent | undefined, filePath = 'game-design.json') {
  return ctx.tools.execute({
    callId: CallId(`game-team-${++callNumber}`),
    name: 'game_team_start',
    arguments: { file_path: filePath },
    signal: new AbortController().signal,
    ...lead === undefined ? {} : { agent: lead },
  })
}

function startIdea(
  ctx: Context,
  lead: Agent | undefined,
  idea = 'A cooperative garden game about restoring signals.',
  designPath?: string,
) {
  return ctx.tools.execute({
    callId: CallId(`game-idea-${++callNumber}`),
    name: 'game_idea_start',
    arguments: { idea, ...designPath === undefined ? {} : { design_path: designPath } },
    signal: new AbortController().signal,
    ...lead === undefined ? {} : { agent: lead },
  })
}

function routeFeedback(ctx: Context, lead: Agent | undefined, filePath?: string) {
  return ctx.tools.execute({
    callId: CallId(`game-feedback-${++callNumber}`),
    name: 'game_feedback_route',
    arguments: { ...filePath === undefined ? {} : { file_path: filePath } },
    signal: new AbortController().signal,
    ...lead === undefined ? {} : { agent: lead },
  })
}

function prepareRelease(
  ctx: Context,
  caller: Agent | undefined,
  overrides: Record<string, unknown> = {},
) {
  return ctx.tools.execute({
    callId: CallId(`game-release-${++callNumber}`),
    name: 'game_release_prepare',
    arguments: {
      release_version: '1.0.0',
      artifact_paths: ['build.zip'],
      evidence_paths: ['evidence.json'],
      rollback_ref: 'refs/tags/0.9.0',
      rollback_instructions: 'Restore refs/tags/0.9.0 and republish its build.',
      ...overrides,
    },
    signal: new AbortController().signal,
    ...caller === undefined ? {} : { agent: caller },
  })
}

async function completeReleaseUpstream(ctx: Context, lead: Agent, root: string): Promise<void> {
  writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
  await execute(ctx, lead)
  for (const group of [['task-1'], ['task-2', 'task-3'], ['task-4']]) {
    for (const id of group) {
      const task = ctx.agentTeams.getTask(lead, TeamTaskId(id))
      await ctx.agentTeams.updateTask(lead, {
        taskId: task.id,
        expectedRevision: task.revision,
        action: 'complete',
      })
    }
    await execute(ctx, lead)
  }
  writeFileSync(join(root, 'build.zip'), 'artifact')
  writeFileSync(join(root, 'evidence.json'), '{"outcome":"pass"}\n')
}

function writeEvidence(
  root: string,
  outcome: 'pass' | 'fail' | 'mixed',
  id = '019c1d2e-3f40-7123-8123-123456789abc',
  note: string | null = 'Jump input dropped.',
): void {
  const directory = join(root, 'evidence', 'playtests')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'latest.json'), JSON.stringify({
    version: 1,
    id,
    createdAt: 30,
    adapter: 'godot-web',
    generation: '1',
    previewUrl: '/game-preview/assets/1/index.html',
    startedAt: 10,
    endedAt: 20,
    outcome,
    ...note === null ? {} : { note },
    telemetry: { sequence: -1, logs: [] },
  }))
}

async function setup(
  config: GameTeamConfig = {},
  options: { permissionProbe?: boolean } = {},
): Promise<{ ctx: Context; lead: Agent; root: string; permissions?: PermissionProbe }> {
  const ctx = new Context()
  context = ctx
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Commands)
  if (options.permissionProbe === true) await ctx.plugin(PermissionProbe)
  const permissions = options.permissionProbe === true
    ? ctx.get('permissionPresets') as unknown as PermissionProbe
    : undefined
  const root = mkdtempSync(join(tmpdir(), 'dsh-game-team-'))
  roots.push(root)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, '.sessions') })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(SubagentService)
  await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })
  await ctx.plugin(TeamService)
  await ctx.plugin(ToolAgentTeam)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  const gameTeamConfig = Object.assign({
    provider: 'spawn', context: 'fresh', maxDesignBytes: 1_048_576, maxIdeaChars: 64,
    maxReleaseManifestBytes: 4_096,
  }, config)
  await ctx.plugin(GameTeam, gameTeamConfig)
  ctx.llm.registerAdapter(['mock'], new MockAdapter(Array.from({ length: 20 }, () => textResponse('ROLE_READY'))))
  const lead = ctx.agentLoop.create(SessionId('game-team-lead'), { provider: 'mock', model: 'mock' }, { cwd: root })
  return { ctx, lead, root, ...permissions === undefined ? {} : { permissions } }
}

describe('game-team bootstrap', () => {
  it('derives a fixed role roster and dependency-ordered project plan', () => {
    const plan = GameTeam.createGameDevelopmentPlan('Signal Garden', 'game-design.json')
    expect(plan.roles.map(role => role.name)).toEqual([
      'game-designer', 'gameplay-engineer', 'art-director', 'qa-playtester', 'release-integrator',
    ])
    expect(plan.tasks.map(task => [task.key, task.blockedBy])).toEqual([
      ['design', []],
      ['gameplay', ['design']],
      ['art', ['design']],
      ['qa', ['gameplay', 'art']],
      ['release', ['qa']],
    ])
    expect(plan.tasks.flatMap(task => task.writeScopes)).toEqual([
      'game-design.json', 'design', 'scripts', 'scenes', 'assets', 'audio', 'ui', 'tests', 'evidence', 'deliverables',
    ])

    const configured = structuredClone(GameTeam.DEFAULT_GAME_TEAM_TEMPLATE)
    configured.roles.art.enabled = false
    configured.workflow.qa.blockedBy = ['gameplay']
    const reduced = GameTeam.createGameDevelopmentPlan('Signal Garden', 'design/spec.json', configured)
    expect(reduced.roles.map(role => role.key)).toEqual(['design', 'gameplay', 'qa', 'release'])
    expect(reduced.tasks.map(task => [task.key, task.blockedBy])).toEqual([
      ['design', []], ['gameplay', ['design']], ['qa', ['gameplay']], ['release', ['qa']],
    ])
    expect(reduced.tasks[0]?.writeScopes).toEqual(['design/spec.json', 'design'])
  })

  it('validates before mutation, creates the durable team once, and resumes without duplicates', async () => {
    const { ctx, lead, root } = await setup()
    writeFileSync(join(root, 'game-design.json'), JSON.stringify({ version: 1 }))
    const invalid = await execute(ctx, lead)
    expect(invalid.isError).toBe(true)
    expect(resultText(invalid)).toContain('must pass game_design_validate')
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead'])
    expect(ctx.agentTeams.listTasks(lead)).toEqual([])

    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    const created = await execute(ctx, lead)
    expect(created.isError).toBe(false)
    const createdValue = JSON.parse(resultText(created)) as {
      createdMembers: string[]
      existingMembers: string[]
      createdTasks: string[]
      existingTasks: string[]
      tasks: Array<{ id: string; status: string; ownerName?: string; blockedBy: string[]; ready: boolean }>
      finalTaskId: string
    }
    expect(createdValue.createdMembers).toHaveLength(5)
    expect(createdValue.existingMembers).toEqual([])
    expect(createdValue.createdTasks).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5'])
    expect(createdValue.existingTasks).toEqual([])
    expect(createdValue.tasks).toMatchObject([
      { id: 'task-1', status: 'in_progress', ownerName: 'game-designer', blockedBy: [], ready: false },
      { id: 'task-2', status: 'pending', blockedBy: ['task-1'], ready: false },
      { id: 'task-3', status: 'pending', blockedBy: ['task-1'], ready: false },
      { id: 'task-4', status: 'pending', blockedBy: ['task-2', 'task-3'], ready: false },
      { id: 'task-5', status: 'pending', blockedBy: ['task-4'], ready: false },
    ])
    expect(createdValue.finalTaskId).toBe('task-5')

    const resumed = await execute(ctx, lead)
    expect(resumed.isError).toBe(false)
    const resumedValue = JSON.parse(resultText(resumed)) as {
      createdMembers: string[]
      existingMembers: string[]
      createdTasks: string[]
      existingTasks: string[]
    }
    expect(resumedValue.createdMembers).toEqual([])
    expect(resumedValue.existingMembers).toEqual([
      'game-designer', 'gameplay-engineer', 'art-director', 'qa-playtester', 'release-integrator',
    ])
    expect(resumedValue.createdTasks).toEqual([])
    expect(resumedValue.existingTasks).toEqual(['task-1', 'task-2', 'task-3', 'task-4', 'task-5'])
    expect(ctx.agentTeams.listMembers(lead)).toHaveLength(6)
    expect(ctx.agentTeams.listTasks(lead)).toHaveLength(5)
  })

  it('applies configured provider/model routes only while creating missing roles', async () => {
    const template = structuredClone(GameTeam.DEFAULT_GAME_TEAM_TEMPLATE)
    template.roles.design.primary = { provider: 'glm', model: 'glm-5' }
    template.roles.gameplay.primary = { provider: 'openrouter', model: 'qwen/qwen3-coder' }
    template.roles.gameplay.fallback = { provider: 'mock', model: 'fallback' }
    template.roles.gameplay.maxTokens = 12_345
    const { ctx, lead, root } = await setup({ template })
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    const spawn = vi.spyOn(ctx.agentTeams, 'spawnTeammate')

    expect((await execute(ctx, lead)).isError).toBe(false)
    const routes = new Map(spawn.mock.calls.map(([, request]) => [request.name, request.agentOptions]))
    expect(routes.get('game-designer')).toEqual({ provider: 'glm', model: 'glm-5', maxTokens: 32_768 })
    expect(routes.get('gameplay-engineer')).toEqual({
      provider: 'openrouter', model: 'qwen/qwen3-coder', maxTokens: 12_345,
      gameTeamFallback: { provider: 'mock', model: 'fallback' },
    })
    expect(routes.get('art-director')).toEqual({ maxTokens: 32_768 })

    spawn.mockClear()
    expect((await execute(ctx, lead)).isError).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('switches a live role through the Host command and records the durable fallback route', async () => {
    const template = structuredClone(GameTeam.DEFAULT_GAME_TEAM_TEMPLATE)
    template.roles.gameplay.primary = { provider: 'mock', model: 'mock' }
    template.roles.gameplay.fallback = { provider: 'fallback', model: 'coder' }
    template.roles.gameplay.permissionPreset = 'workspace-write'
    const { ctx, lead, root, permissions } = await setup({ template }, { permissionProbe: true })
    const fallback = new MockAdapter([textResponse('FALLBACK_READY')])
    ctx.llm.registerAdapter(['fallback'], fallback)
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    expect((await execute(ctx, lead)).isError).toBe(false)

    const execution = await ctx.commands.execute(
      lead, '/game-team-fallback gameplay', [], new AbortController().signal,
    )
    expect(execution?.result).toMatchObject({ kind: 'success', text: 'Role gameplay switched to fallback/coder.' })
    const member = ctx.agentTeams.listMembers(lead).find(candidate => candidate.name === 'gameplay-engineer')
    if (member === undefined) throw new Error('gameplay fixture member missing')
    await ctx.agents.get(member.id)?.whenIdle()
    expect(fallback.requests).toHaveLength(1)
    expect(fallback.requests[0]).toMatchObject({ provider: 'fallback', model: 'coder' })
    expect(permissions?.sets).toContainEqual({ sessionId: member.id, preset: 'workspace-write' })
    expect(lead.session.events.findLast(event => event.type === 'game-team/fallback')).toMatchObject({
      data: {
        memberId: member.id,
        role: 'gameplay',
        route: { provider: 'fallback', model: 'coder' },
        reason: 'manual',
      },
    })
  })

  it('retries a failed role request on its fallback route and logs the automatic switch', async () => {
    const template = structuredClone(GameTeam.DEFAULT_GAME_TEAM_TEMPLATE)
    template.roles.gameplay.primary = { provider: 'primary', model: 'coder' }
    template.roles.gameplay.fallback = { provider: 'fallback', model: 'coder' }
    template.roles.gameplay.maxTokens = 7_777
    const { ctx, lead, root } = await setup({ template })
    const primary = new MockAdapter([textResponse('PRIMARY_READY'), failModel('primary unavailable', 'SERVICE_UNAVAILABLE')])
    const fallback = new MockAdapter([textResponse('FALLBACK_READY')])
    ctx.llm.registerAdapter(['primary'], primary)
    ctx.llm.registerAdapter(['fallback'], fallback)
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    expect((await execute(ctx, lead)).isError).toBe(false)

    await ctx.agentTeams.sendMessage(lead, {
      target: 'gameplay-engineer',
      content: [{ type: 'text', text: 'Continue the assigned gameplay task.' }],
      delivery: 'wakeup',
      signal: new AbortController().signal,
    })
    await vi.waitFor(() => { expect(fallback.requests).toHaveLength(1) })
    expect(primary.requests).toHaveLength(2)
    expect(primary.requests[1]).toMatchObject({ provider: 'primary', model: 'coder', maxTokens: 7_777 })
    expect(fallback.requests[0]).toMatchObject({ provider: 'fallback', model: 'coder', maxTokens: 7_777 })
    expect(lead.session.events.findLast(event => event.type === 'game-team/fallback')).toMatchObject({
      data: {
        role: 'gameplay',
        route: { provider: 'fallback', model: 'coder' },
        reason: 'request-error',
        failureCode: 'SERVICE_UNAVAILABLE',
      },
    })
  })

  it('rejects unresolved role permissions before creating Team state', async () => {
    const template = structuredClone(GameTeam.DEFAULT_GAME_TEAM_TEMPLATE)
    template.roles.design.permissionPreset = 'workspace-write'
    const { ctx, lead, root } = await setup({ template })
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    const result = await execute(ctx, lead)
    expect(resultText(result)).toContain('permission presets are not composed')
    expect(ctx.agentTeams.listTasks(lead)).toEqual([])
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead'])
  })

  it('turns a raw idea into one durable designer intake before full team bootstrap', async () => {
    const { ctx, lead, root } = await setup()
    expect(ctx.tools.get('game_idea_start')?.presentCall?.({ idea: 'Garden game' })).toEqual({
      card: 'generic',
      title: 'Start game design intake at game-design.json',
      kind: 'edit',
      locations: [{ path: 'game-design.json' }],
    })
    const created = await startIdea(ctx, lead)
    expect(created.isError).toBe(false)
    expect(JSON.parse(resultText(created))).toMatchObject({
      action: 'created',
      designPath: 'game-design.json',
      memberName: 'game-designer',
      taskId: 'task-1',
      taskStatus: 'in_progress',
      ready: false,
      nextTool: 'game_team_start',
    })
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead', 'game-designer'])
    expect(ctx.agentTeams.getTask(lead, TeamTaskId('task-1'))).toMatchObject({
      subject: 'game-intake/v1: game-design.json',
      ownerName: 'game-designer',
      writeScopes: ['game-design.json', 'design'],
    })

    const resumed = await startIdea(ctx, lead)
    expect(JSON.parse(resultText(resumed))).toMatchObject({ action: 'resumed', taskId: 'task-1' })
    expect(ctx.agentTeams.listMembers(lead)).toHaveLength(2)
    expect(ctx.agentTeams.listTasks(lead)).toHaveLength(1)

    const intake = ctx.agentTeams.getTask(lead, TeamTaskId('task-1'))
    await ctx.agentTeams.updateTask(lead, {
      taskId: intake.id,
      expectedRevision: intake.revision,
      action: 'complete',
    })
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    const bootstrapped = await execute(ctx, lead)
    const value = JSON.parse(resultText(bootstrapped)) as {
      createdMembers: string[]
      existingMembers: string[]
    }
    expect(value.createdMembers).toEqual([
      'gameplay-engineer', 'art-director', 'qa-playtester', 'release-integrator',
    ])
    expect(value.existingMembers).toEqual(['game-designer'])
  })

  it('rejects invalid or conflicting raw-idea intake without duplicating durable state', async () => {
    const { ctx, lead } = await setup()
    expect((await startIdea(ctx, undefined)).isError).toBe(true)
    expect(resultText(await startIdea(ctx, lead, ' '))).toContain('idea must be a non-empty string')
    expect(resultText(await startIdea(ctx, lead, 'x'.repeat(65)))).toContain('64-character limit')
    expect(resultText(await startIdea(ctx, lead, 'Idea', '/absolute.json'))).toContain('invalid workspace-relative write scope')

    const noCwdLead = ctx.agentLoop.create(SessionId('game-idea-no-cwd'), { provider: 'mock', model: 'mock' })
    expect(resultText(await startIdea(ctx, noCwdLead))).toContain('requires a project working directory')
    const membership = vi.spyOn(ctx.agentTeams, 'membership').mockReturnValue({
      root: lead,
      id: TeamId(lead.id),
      role: 'teammate',
      name: 'not-lead',
    })
    expect(resultText(await startIdea(ctx, lead))).toContain('only to the Team Lead')
    membership.mockRestore()

    const members = ctx.agentTeams.listMembers(lead)
    const leadMember = members[0]
    if (leadMember === undefined) throw new Error('Team fixture did not expose its Lead member.')
    const conflicting = vi.spyOn(ctx.agentTeams, 'listMembers').mockReturnValue([
      ...members,
      { ...leadMember, name: 'game-designer', description: 'Unrelated responsibility.' },
    ])
    expect(resultText(await startIdea(ctx, lead))).toContain('already used by another responsibility')
    conflicting.mockRestore()
    const failed = vi.spyOn(ctx.agentTeams, 'listMembers').mockReturnValue([
      ...members,
      {
        ...leadMember,
        name: 'game-designer',
        description: 'Game design director for the current project.',
        status: 'failed' as const,
      },
    ])
    expect(resultText(await startIdea(ctx, lead))).toContain('durably failed')
    failed.mockRestore()

    expect((await startIdea(ctx, lead)).isError).toBe(false)
    expect(resultText(await startIdea(ctx, lead, 'A different game idea.'))).toContain('different game idea')
  })

  it('rejects callers and unreadable designs before Team mutation and declares read presentation', async () => {
    const { ctx, lead, root } = await setup()
    expect(ctx.tools.get('game_team_start')?.presentCall?.({ file_path: 'game-design.json' })).toEqual({
      card: 'generic',
      title: 'Start game development team from game-design.json',
      kind: 'read',
      locations: [{ path: 'game-design.json' }],
    })

    expect((await execute(ctx, undefined)).isError).toBe(true)
    expect((await execute(ctx, lead, ' ')).isError).toBe(true)
    expect((await execute(ctx, lead, 'missing.json')).isError).toBe(true)
    expect(resultText(await execute(ctx, lead, join(root, 'game-design.json')))).toContain('invalid workspace-relative write scope')
    mkdirSync(join(root, 'design-dir'))
    expect((await execute(ctx, lead, 'design-dir')).isError).toBe(true)
    writeFileSync(join(root, 'broken.json'), Buffer.from([0xff]))
    expect(resultText(await execute(ctx, lead, 'broken.json'))).toContain('invalid UTF-8 JSON')

    const membership = vi.spyOn(ctx.agentTeams, 'membership').mockReturnValue({
      root: lead,
      id: TeamId(lead.id),
      role: 'teammate',
      name: 'not-lead',
    })
    expect(resultText(await execute(ctx, lead))).toContain('only to the Team Lead')
    membership.mockRestore()

    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    const noCwdLead = ctx.agentLoop.create(SessionId('game-team-no-cwd'), { provider: 'mock', model: 'mock' })
    expect(resultText(await execute(ctx, noCwdLead))).toContain('requires a project working directory')
  })

  it('refuses a reserved role name with another responsibility', async () => {
    const { ctx, lead, root } = await setup()
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    await ctx.agentTeams.spawnTeammate(lead, {
      name: 'game-designer',
      description: 'Unrelated responsibility.',
      prompt: [{ type: 'text', text: 'Wait.' }],
      context: 'fresh',
      provider: 'spawn',
      signal: new AbortController().signal,
    })
    expect(resultText(await execute(ctx, lead))).toContain('already used by another responsibility')
    expect(ctx.agentTeams.listTasks(lead)).toEqual([])
  })

  it('requires a new root Session when a matching durable role failed', async () => {
    const { ctx, lead, root } = await setup()
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    await expect(ctx.agentTeams.spawnTeammate(lead, {
      name: 'game-designer',
      description: 'Game design director for the current project.',
      prompt: [{ type: 'text', text: 'Wait.' }],
      context: 'fresh',
      provider: 'missing',
      signal: new AbortController().signal,
    })).rejects.toThrow()
    expect(resultText(await execute(ctx, lead))).toContain('durably failed')
    expect(ctx.agentTeams.listTasks(lead)).toEqual([])
  })

  it('routes failed evidence into one idempotent correction and dependent QA re-test', async () => {
    const { ctx, lead, root } = await setup()
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    expect((await execute(ctx, lead)).isError).toBe(false)
    writeEvidence(root, 'fail')

    const created = await routeFeedback(ctx, lead)
    expect(created.isError).toBe(false)
    expect(JSON.parse(resultText(created))).toEqual({
      evidencePath: 'evidence/playtests/latest.json',
      evidenceId: '019c1d2e-3f40-7123-8123-123456789abc',
      outcome: 'fail',
      action: 'created',
      correctionTaskId: 'task-6',
      correctionStatus: 'in_progress',
      verificationTaskId: 'task-7',
      verificationStatus: 'pending',
    })
    expect(ctx.agentTeams.getTask(lead, TeamTaskId('task-6'))).toMatchObject({
      ownerName: 'gameplay-engineer', status: 'in_progress', writeScopes: ['scripts', 'scenes', 'tests'],
    })
    expect(ctx.agentTeams.listTasks(lead).at(-1)).toMatchObject({
      id: 'task-7', blockedBy: ['task-6'], status: 'pending', ready: false,
    })

    const resumed = await routeFeedback(ctx, lead)
    expect(JSON.parse(resultText(resumed))).toMatchObject({ action: 'resumed', correctionTaskId: 'task-6' })
    expect(ctx.agentTeams.listTasks(lead)).toHaveLength(7)

    const correction = ctx.agentTeams.listTasks(lead).find(task => task.id === 'task-6')!
    await ctx.agentTeams.updateTask(lead, {
      taskId: correction.id,
      expectedRevision: correction.revision,
      action: 'complete',
    })
    const routedQa = await routeFeedback(ctx, lead)
    expect(JSON.parse(resultText(routedQa))).toMatchObject({
      action: 'resumed', correctionStatus: 'completed', verificationStatus: 'in_progress',
    })
    expect(ctx.agentTeams.listTasks(lead).find(task => task.id === 'task-7')).toMatchObject({
      ownerName: 'qa-playtester', status: 'in_progress', ready: false,
    })

    writeEvidence(root, 'mixed', '019c1d2e-3f40-7123-8123-123456789abd', null)
    expect(JSON.parse(resultText(await routeFeedback(ctx, lead)))).toMatchObject({
      outcome: 'mixed', action: 'created', correctionTaskId: 'task-8', verificationTaskId: 'task-9',
    })
    expect(ctx.agentTeams.getTask(lead, TeamTaskId('task-8')).description).toContain('No player note was supplied.')

    writeEvidence(root, 'fail', '019c1d2e-3f40-7123-8123-123456789abe')
    const members = ctx.agentTeams.listMembers(lead)
    const failedRoster = vi.spyOn(ctx.agentTeams, 'listMembers').mockReturnValue(members.map(member =>
      member.name === 'gameplay-engineer' ? { ...member, status: 'failed' as const } : member))
    expect(resultText(await routeFeedback(ctx, lead))).toContain('cannot route work to failed member')
    failedRoster.mockRestore()
    expect(ctx.tools.get('game_feedback_route')?.presentCall?.({})).toEqual({
      card: 'generic',
      title: 'Route game feedback evidence/playtests/latest.json',
      kind: 'read',
      locations: [{ path: 'evidence/playtests/latest.json' }],
    })
  })

  it('writes one immutable versioned release manifest and resumes identical delivery', async () => {
    const { ctx, lead, root } = await setup()
    await completeReleaseUpstream(ctx, lead, root)
    expect(ctx.tools.get('game_release_prepare')?.presentCall?.({
      release_version: '1.0.0',
      artifact_paths: ['build.zip'],
      evidence_paths: ['evidence.json'],
      rollback_ref: 'previous',
      rollback_instructions: 'restore',
    })).toEqual({
      card: 'generic',
      title: 'Prepare game release 1.0.0',
      kind: 'edit',
      locations: [{ path: 'game-release-1.0.0.json' }],
    })
    const created = await prepareRelease(ctx, lead, { notes: 'First playable release.' })
    expect(JSON.parse(resultText(created))).toEqual({
      action: 'created',
      releaseVersion: '1.0.0',
      manifestPath: 'game-release-1.0.0.json',
      artifacts: ['build.zip'],
      evidence: ['evidence.json'],
      rollbackRef: 'refs/tags/0.9.0',
    })
    expect(JSON.parse(readFileSync(join(root, 'game-release-1.0.0.json'), 'utf8'))).toMatchObject({
      version: 1,
      releaseVersion: '1.0.0',
      artifacts: [{ path: 'build.zip', size: 8 }],
      evidence: [{ path: 'evidence.json' }],
      rollback: {
        ref: 'refs/tags/0.9.0',
        instructions: 'Restore refs/tags/0.9.0 and republish its build.',
      },
      notes: 'First playable release.',
    })
    expect(JSON.parse(resultText(await prepareRelease(ctx, lead, {
      notes: 'First playable release.',
    })))).toMatchObject({ action: 'resumed' })

    const releaseMembership = vi.spyOn(ctx.agentTeams, 'membership').mockReturnValue({
      root: lead,
      id: TeamId(lead.id),
      role: 'teammate',
      name: 'release-integrator',
    })
    const stat = ctx.fs.stat.bind(ctx.fs)
    const withoutSize = vi.spyOn(ctx.fs, 'stat').mockImplementation(async (target, signal) => {
      const info = await stat(target, signal)
      return target.displayPath.endsWith('build.zip') && info?.type === 'file'
        ? { version: info.version, type: info.type }
        : info
    })
    expect((await prepareRelease(ctx, lead, {
      release_version: '1.0.1', output_path: 'custom-release.json',
    })).isError).toBe(false)
    withoutSize.mockRestore()
    releaseMembership.mockRestore()

    writeFileSync(join(root, 'build.zip'), 'changed artifact')
    expect(resultText(await prepareRelease(ctx, lead, {
      notes: 'First playable release.',
    }))).toContain('already exists with different content')
  })

  it('rejects unsafe or incomplete release inputs before publishing a manifest', async () => {
    const { ctx, lead, root } = await setup()
    expect((await prepareRelease(ctx, undefined)).isError).toBe(true)
    expect(resultText(await prepareRelease(ctx, lead))).toContain('requires completed upstream task')
    expect(resultText(await prepareRelease(ctx, lead, { release_version: '../bad' }))).toContain('may contain only')
    expect(resultText(await prepareRelease(ctx, lead, {
      release_version: 'x'.repeat(16_385),
    }))).toContain('16384-character limit')
    expect(resultText(await prepareRelease(ctx, lead, { rollback_ref: ' ' }))).toContain('rollback_ref must')
    expect(resultText(await prepareRelease(ctx, lead, { rollback_instructions: ' ' }))).toContain('rollback_instructions must')
    expect(resultText(await prepareRelease(ctx, lead, { notes: ' ' }))).toContain('notes must')
    expect(resultText(await prepareRelease(ctx, lead, { artifact_paths: [] }))).toContain('at least one path')
    expect(resultText(await prepareRelease(ctx, lead, {
      artifact_paths: Array.from({ length: 65 }, (_, index) => `a-${index}`),
    }))).toContain('64-entry limit')
    expect(resultText(await prepareRelease(ctx, lead, {
      artifact_paths: ['build.zip', 'build.zip'],
    }))).toContain('duplicate paths')

    const noCwd = ctx.agentLoop.create(SessionId('game-release-no-cwd'), { provider: 'mock', model: 'mock' })
    expect(resultText(await prepareRelease(ctx, noCwd))).toContain('requires a project working directory')
    const wrongMember = vi.spyOn(ctx.agentTeams, 'membership').mockReturnValue({
      root: lead, id: TeamId(lead.id), role: 'teammate', name: 'qa-playtester',
    })
    expect(resultText(await prepareRelease(ctx, lead))).toContain('only to the Team Lead or release-integrator')
    wrongMember.mockRestore()

    await completeReleaseUpstream(ctx, lead, root)
    expect(resultText(await prepareRelease(ctx, lead, { artifact_paths: ['missing.zip'] }))).toContain('not found')
    mkdirSync(join(root, 'artifact-dir'))
    expect(resultText(await prepareRelease(ctx, lead, { artifact_paths: ['artifact-dir'] }))).toContain('not a regular file')
    writeFileSync(join(root, 'game-design.json'), '{}')
    expect(resultText(await prepareRelease(ctx, lead))).toContain('requires a valid current design')
    writeFileSync(join(root, 'game-design.json'), Buffer.from([0xff]))
    expect(resultText(await prepareRelease(ctx, lead))).toContain('invalid UTF-8 JSON')
    writeFileSync(join(root, 'game-design.json'), readFileSync(SAMPLE_PATH))
    expect(resultText(await prepareRelease(ctx, lead, { notes: 'x'.repeat(4_000) }))).toContain('manifest exceeds')
    mkdirSync(join(root, 'manifest-dir'))
    expect(resultText(await prepareRelease(ctx, lead, { output_path: 'manifest-dir' }))).toContain('not a regular file')
    expect(resultText(await prepareRelease(ctx, lead, { output_path: '/outside.json' }))).toContain('invalid workspace-relative write scope')
  })

  it('records passing evidence without creating work and rejects invalid routing inputs', async () => {
    const { ctx, lead, root } = await setup()
    writeEvidence(root, 'pass')
    expect(JSON.parse(resultText(await routeFeedback(ctx, lead)))).toEqual({
      evidencePath: 'evidence/playtests/latest.json',
      evidenceId: '019c1d2e-3f40-7123-8123-123456789abc',
      outcome: 'pass',
      action: 'none',
    })
    expect(ctx.agentTeams.listTasks(lead)).toEqual([])
    expect((await routeFeedback(ctx, undefined)).isError).toBe(true)
    expect(resultText(await routeFeedback(ctx, lead, ' '))).toContain('file_path must be a non-empty string')
    expect(resultText(await routeFeedback(ctx, lead, 'missing.json'))).toContain('playtest evidence not found')
    mkdirSync(join(root, 'evidence-dir'))
    expect(resultText(await routeFeedback(ctx, lead, 'evidence-dir'))).toContain('not a regular file')
    writeFileSync(join(root, 'broken.json'), Buffer.from([0xff]))
    expect(resultText(await routeFeedback(ctx, lead, 'broken.json'))).toContain('invalid UTF-8 JSON')
    writeFileSync(join(root, 'invalid.json'), '{}')
    expect(resultText(await routeFeedback(ctx, lead, 'invalid.json'))).toContain('invalid version-1 playtest evidence')

    writeEvidence(root, 'mixed', '019c1d2e-3f40-7123-8123-123456789abd', null)
    expect(resultText(await routeFeedback(ctx, lead))).toContain('requires game_team_start')
    const noCwdLead = ctx.agentLoop.create(SessionId('game-feedback-no-cwd'), { provider: 'mock', model: 'mock' })
    expect(resultText(await routeFeedback(ctx, noCwdLead))).toContain('requires a project working directory')

    const membership = vi.spyOn(ctx.agentTeams, 'membership').mockReturnValue({
      root: lead,
      id: TeamId(lead.id),
      role: 'teammate',
      name: 'not-lead',
    })
    expect(resultText(await routeFeedback(ctx, lead))).toContain('only to the Team Lead')
    membership.mockRestore()
  })
})
