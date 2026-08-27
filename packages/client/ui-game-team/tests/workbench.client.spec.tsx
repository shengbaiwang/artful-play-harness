// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  createSnapshotStore, type SettingsScope, type SettingsScopeSnapshot,
} from '@deepseek-ai/dsh-client-runtime/client'
import { en } from '../src/client/locales.ts'
import { TeamWorkbench, type TeamWorkbenchProps } from '../src/client/TeamWorkbench.tsx'
import {
  decodeGameTeamSettings, type GameTeamSettings, type GameTeamTemplate,
} from '../src/client/types.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function translator(key: keyof typeof en, params?: Record<string, string | number>): string {
  let value: string = en[key]
  for (const [name, replacement] of Object.entries(params ?? {})) {
    value = value.replace(`{${name}}`, String(replacement))
  }
  return value
}

function template(): GameTeamTemplate {
  return {
    name: 'Universal game team',
    roles: {
      design: { primary: { provider: 'glm', model: 'glm-vision' }, maxTokens: 24_000, permissionPreset: 'workspace-write', requiresVision: false, enabled: true },
      gameplay: { primary: { provider: 'qwen', model: 'qwen3-coder' }, fallback: { provider: 'openrouter', model: 'qwen/qwen3-coder' }, maxTokens: 24_000, permissionPreset: 'workspace-write', requiresVision: false, enabled: true },
      art: { primary: { provider: 'glm', model: 'glm-vision' }, maxTokens: 16_000, permissionPreset: 'workspace-write', requiresVision: true, enabled: true },
      qa: { primary: { provider: 'qwen', model: 'qwen3-coder' }, maxTokens: 12_000, permissionPreset: 'workspace-write', requiresVision: false, enabled: true },
      release: { primary: { provider: 'openrouter', model: 'qwen/qwen3-coder' }, maxTokens: 12_000, permissionPreset: 'workspace-write', requiresVision: false, enabled: true },
    },
    workflow: {
      design: { blockedBy: [], writeScopes: ['game-design.json', 'design'] },
      gameplay: { blockedBy: ['design'], writeScopes: ['scripts', 'scenes'] },
      art: { blockedBy: ['design'], writeScopes: ['assets', 'audio', 'ui'] },
      qa: { blockedBy: ['gameplay', 'art'], writeScopes: ['tests', 'evidence'] },
      release: { blockedBy: ['qa'], writeScopes: ['deliverables'] },
    },
  }
}

function settingsScope(initial: GameTeamSettings) {
  const store = createSnapshotStore<SettingsScopeSnapshot<GameTeamSettings>>({
    status: 'ready', value: initial, base: undefined, user: initial, revision: 1,
    writable: true, mode: 'host',
  })
  const set = vi.fn(async (field: string, value: unknown) => {
    if (field !== 'state') throw new Error(`unexpected field: ${field}`)
    store.update((state) => {
      state.value = { state: value as GameTeamSettings['state'] }
      state.user = state.value
      state.revision = (state.revision ?? 0) + 1
    })
  })
  const scope: SettingsScope<GameTeamSettings> = {
    getSnapshot: () => store.getSnapshot(),
    subscribe: listener => store.subscribe(listener),
    set,
    unset: vi.fn(async () => {}),
  }
  return { scope, set }
}

function mount(initial: GameTeamSettings = { state: { template: template(), versions: [] } }) {
  const settings = settingsScope(initial)
  const groups = [
    { id: 'glm', name: 'GLM', models: [{ id: 'glm-vision', name: 'GLM Vision', inputModalities: ['text', 'image'], maxTokens: 32_000 }] },
    { id: 'qwen', name: 'Qwen', models: [{ id: 'qwen3-coder', name: 'Qwen3 Coder', inputModalities: ['text'], maxTokens: 32_000 }] },
    { id: 'openrouter', name: 'OpenRouter', models: [{ id: 'qwen/qwen3-coder', name: 'Qwen3 Coder via OpenRouter', inputModalities: ['text'], maxTokens: 32_000 }] },
  ]
  const models = vi.fn(async () => ({ result: { ok: true as const, value: {
    current: { provider: 'glm', model: 'glm-vision' },
    routable: true,
    groups,
    failures: [],
  } } }))
  const selectModel = vi.fn(async (request: { provider: string; model: string }) => ({
    result: { ok: true as const, value: { selected: { provider: request.provider, model: request.model } } },
  }))
  const inspectProviders = vi.fn(async () => [
    { provider: 'glm', active: true, credential: 'configured' as const },
    { provider: 'qwen', active: true, credential: 'configured' as const },
    { provider: 'openrouter', active: true, credential: 'configured' as const },
  ])
  const inspectGodot = vi.fn(async () => ({ ok: true, message: 'Godot Web export completed.' }))
  const command = vi.fn(async () => ({ ok: true }))
  const useProjection = ((key: string) => key === 'permissions' ? {
    options: [
      { value: 'workspace-write', name: 'Workspace write' },
      { value: 'danger-full-access', name: 'Full access' },
    ],
    currentValue: 'workspace-write',
  } : key === 'gameTeam' ? {
    members: [{ id: 'gameplay-id', name: 'gameplay-engineer', phase: 'active' }],
    tasks: [{ id: 'task-1', subject: 'game-dev/v1: design and acceptance', status: 'in_progress', ownerName: 'game-designer', blockedBy: [], ready: false }],
    fallbacks: [],
  } : undefined) as TeamWorkbenchProps['useProjection']
  const props = {
    sessionId: 'team-session',
    sessions: { models, selectModel },
    settings: settings.scope,
    inspectProviders,
    inspectGodot,
    command,
    useProjection,
    t: translator,
  } as unknown as TeamWorkbenchProps
  return {
    ...settings, models, selectModel, inspectProviders, inspectGodot, command,
    view: render(<TeamWorkbench {...props} />),
  }
}

describe('TeamWorkbench', () => {
  it('configures generic primary/fallback routes, budget, permission, and a version atomically', async () => {
    const { set } = mount()
    await screen.findByText('Configuration ready')
    expect(screen.getByRole('option', { name: 'GLM Vision' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Qwen3 Coder' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Qwen3 Coder via OpenRouter' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Gameplay engineer/u }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Primary model' }), {
      target: { value: JSON.stringify(['openrouter', 'qwen/qwen3-coder']) },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Fallback model' }), {
      target: { value: JSON.stringify(['glm', 'glm-vision']) },
    })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Output budget / request' }), { target: { value: '20000' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Permission preset' }), { target: { value: 'danger-full-access' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save team configuration' }))
    await waitFor(() => { expect(set).toHaveBeenCalledOnce() })

    const state = set.mock.calls[0]?.[1] as GameTeamSettings['state']
    expect(set.mock.calls[0]?.[0]).toBe('state')
    expect(state.template.roles.gameplay).toMatchObject({
      primary: { provider: 'openrouter', model: 'qwen/qwen3-coder' },
      fallback: { provider: 'glm', model: 'glm-vision' },
      maxTokens: 20_000,
      permissionPreset: 'danger-full-access',
    })
    expect(state.versions).toHaveLength(1)
    expect(state.versions[0]?.template).toEqual(state.template)
    expect(screen.getByText('Team configuration and version saved')).toBeTruthy()
  })

  it('switches the Lead immediately without staging team settings', async () => {
    const { selectModel, set } = mount()
    await screen.findByText('Configuration ready')
    fireEvent.change(screen.getByRole('combobox', { name: 'Primary model' }), {
      target: { value: JSON.stringify(['qwen', 'qwen3-coder']) },
    })
    await waitFor(() => { expect(selectModel).toHaveBeenCalledOnce() })

    expect(selectModel).toHaveBeenCalledWith({
      sessionId: 'team-session', provider: 'qwen', model: 'qwen3-coder',
    })
    expect(set).not.toHaveBeenCalled()
  })

  it('runs credential, vision, budget, permission, workflow, and Godot checks before starting the Team', async () => {
    const { inspectGodot, command } = mount()
    await screen.findByText('Configuration ready')
    fireEvent.click(screen.getByRole('button', { name: /Preflight/u }))
    fireEvent.click(screen.getByRole('button', { name: 'Start / resume team' }))

    await waitFor(() => { expect(command).toHaveBeenCalledWith('team-session', '/game-team-start game-design.json') })
    expect(inspectGodot).toHaveBeenCalledOnce()
    expect(screen.getByText('Godot Web export completed.')).toBeTruthy()
    expect(screen.getByText('game_team_start completed; Agent Teams and the task DAG are connected.')).toBeTruthy()
  })

  it('rolls back a saved template by committing a new immutable version', async () => {
    const old = template()
    old.roles.gameplay.primary = { provider: 'glm', model: 'glm-vision' }
    const { set } = mount({ state: { template: template(), versions: [{
      id: 'v1', label: 'Known good', createdAt: 1, template: old,
    }] } })
    await screen.findByText('Configuration ready')
    fireEvent.click(screen.getByRole('button', { name: /Versions/u }))
    fireEvent.click(screen.getByRole('button', { name: 'Rollback to this version' }))
    await waitFor(() => { expect(set).toHaveBeenCalledOnce() })

    const state = set.mock.calls[0]?.[1] as GameTeamSettings['state']
    expect(state.template.roles.gameplay.primary).toEqual({ provider: 'glm', model: 'glm-vision' })
    expect(state.versions[0]?.label).toBe('Rollback · Known good')
    expect(state.versions[1]?.id).toBe('v1')
  })

  it('rejects malformed settings and accepts the complete atomic state', () => {
    expect(decodeGameTeamSettings({ state: { template: {}, versions: [] } })).toBeUndefined()
    const value: GameTeamSettings = { state: { template: template(), versions: [] } }
    expect(decodeGameTeamSettings(value)).toEqual(value)
  })
})
