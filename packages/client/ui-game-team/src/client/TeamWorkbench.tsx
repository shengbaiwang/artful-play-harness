/** macOS-structured, Braun-detailed workbench for a runnable game-development Agent Team. */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { IApiClient, ModelProviderGroup, ModelSelection, SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-permission-presets/client'
import type { GameTeamKey } from './locales.ts'
import {
  cloneGameTeamTemplate,
  decodeGameTeamRuntime,
  GAME_TEAM_ROLE_KEYS,
  type GameTeamChildRole,
  type GameTeamGodotReadiness,
  type GameTeamModelRoute,
  type GameTeamProviderReadiness,
  type GameTeamRuntimeView,
  type GameTeamSettings,
  type GameTeamTemplate,
  type GameTeamTemplateVersion,
} from './types.ts'
import css from './TeamWorkbench.module.css'

type RoleId = 'lead' | GameTeamChildRole
type WorkbenchSection = 'roles' | 'workflow' | 'preflight' | 'versions'

interface RoleDefinition {
  id: RoleId
  index: string
  name: GameTeamKey
  detail: GameTeamKey
  memberName?: string
}

const ROLES: readonly RoleDefinition[] = [
  { id: 'lead', index: '00', name: 'role.lead', detail: 'role.lead.detail' },
  { id: 'design', index: '01', name: 'role.design', detail: 'role.design.detail', memberName: 'game-designer' },
  { id: 'gameplay', index: '02', name: 'role.gameplay', detail: 'role.gameplay.detail', memberName: 'gameplay-engineer' },
  { id: 'art', index: '03', name: 'role.art', detail: 'role.art.detail', memberName: 'art-director' },
  { id: 'qa', index: '04', name: 'role.qa', detail: 'role.qa.detail', memberName: 'qa-playtester' },
  { id: 'release', index: '05', name: 'role.release', detail: 'role.release.detail', memberName: 'release-integrator' },
]

interface TeamWorkbenchInjected {
  sessions: Pick<IApiClient['sessions'], 'models' | 'selectModel'>
  settings: SettingsScope<GameTeamSettings>
  inspectProviders: () => Promise<GameTeamProviderReadiness[]>
  inspectGodot: () => Promise<GameTeamGodotReadiness>
  command: (sessionId: SessionId, line: string) => Promise<{ ok: boolean; message?: string }>
}

/** Complete props supplied by the Team view slot. */
export type TeamWorkbenchProps = ConvViewProps & PropsLocale<'gameTeam'> & TeamWorkbenchInjected

interface ReadinessCheck {
  id: string
  level: 'pass' | 'warning' | 'error'
  label: string
  detail: string
}

function routeValue(route: GameTeamModelRoute): string {
  return JSON.stringify([route.provider, route.model])
}

function parseRoute(value: string): GameTeamModelRoute | undefined {
  if (value === '') return undefined
  const route = JSON.parse(value) as unknown
  if (!Array.isArray(route) || route.length !== 2 || typeof route[0] !== 'string' || typeof route[1] !== 'string') {
    throw new Error('invalid model route value')
  }
  return { provider: route[0], model: route[1] }
}

function findModel(
  groups: readonly ModelProviderGroup[],
  route: GameTeamModelRoute | undefined,
): ModelProviderGroup['models'][number] | undefined {
  if (route === undefined) return undefined
  return groups.find(group => group.id === route.provider)?.models.find(model => model.id === route.model)
}

function hasRoute(groups: readonly ModelProviderGroup[], route: GameTeamModelRoute): boolean {
  return findModel(groups, route) !== undefined
}

function RouteOptions({ groups, current, empty }: {
  groups: readonly ModelProviderGroup[]
  current: GameTeamModelRoute | undefined
  empty: string
}) {
  const unknown = current !== undefined && !hasRoute(groups, current)
  return <>
    <option value="">{empty}</option>
    {unknown ? <option value={routeValue(current)}>Current · {current.provider} / {current.model}</option> : null}
    {groups.map(group => <optgroup key={group.id} label={group.name}>
      {group.models.map(model => <option key={model.id} value={routeValue({ provider: group.id, model: model.id })}>
        {model.name}
      </option>)}
    </optgroup>)}
  </>
}

function runtimeMember(runtime: GameTeamRuntimeView | undefined, role: RoleDefinition) {
  return role.memberName === undefined ? undefined : runtime?.members.find(member => member.name === role.memberName)
}

function workflowErrors(template: GameTeamTemplate): string[] {
  const errors: string[] = []
  if (!template.roles.design.enabled) errors.push('Design role is required.')
  if (!template.roles.release.enabled) errors.push('Release role is required.')
  const enabled = new Set(GAME_TEAM_ROLE_KEYS.filter(role => template.roles[role].enabled))
  const visiting = new Set<GameTeamChildRole>()
  const visited = new Set<GameTeamChildRole>()
  const visit = (role: GameTeamChildRole): void => {
    if (!enabled.has(role) || visited.has(role)) return
    if (visiting.has(role)) { errors.push(`Dependency cycle includes ${role}.`); return }
    visiting.add(role)
    const seen = new Set<GameTeamChildRole>()
    for (const blocker of template.workflow[role].blockedBy) {
      if (seen.has(blocker)) errors.push(`${role} repeats dependency ${blocker}.`)
      if (!enabled.has(blocker)) errors.push(`${role} depends on disabled role ${blocker}.`)
      seen.add(blocker)
      visit(blocker)
    }
    visiting.delete(role)
    visited.add(role)
  }
  for (const role of GAME_TEAM_ROLE_KEYS) visit(role)
  return [...new Set(errors)]
}

function changedFields(before: GameTeamTemplate, after: GameTeamTemplate): number {
  let count = before.name === after.name ? 0 : 1
  for (const role of GAME_TEAM_ROLE_KEYS) {
    const left = before.roles[role]
    const right = after.roles[role]
    for (const field of ['primary', 'fallback', 'maxTokens', 'permissionPreset', 'requiresVision', 'enabled'] as const) {
      if (JSON.stringify(left[field]) !== JSON.stringify(right[field])) count += 1
    }
    if (JSON.stringify(before.workflow[role]) !== JSON.stringify(after.workflow[role])) count += 1
  }
  return count
}

/**
 * Render role, model, permission, budget, task, readiness, and version controls.
 * @param props - Conversation, locale, Host APIs, and settings bindings.
 * @returns The interactive team workbench.
 */
export function TeamWorkbench({
  sessionId, sessions, settings, inspectProviders, inspectGodot, command, useProjection, t,
}: TeamWorkbenchProps) {
  const subscribeSettings = useCallback((listener: () => void) => settings.subscribe(listener), [settings])
  const readSettings = useCallback(() => settings.getSnapshot(), [settings])
  const settingsState = useSyncExternalStore(subscribeSettings, readSettings)
  const runtime = decodeGameTeamRuntime(useProjection('gameTeam'))
  const permissions = useProjection('permissions')
  const [section, setSection] = useState<WorkbenchSection>('roles')
  const [selectedRole, setSelectedRole] = useState<RoleId>('lead')
  const [groups, setGroups] = useState<readonly ModelProviderGroup[]>([])
  const [lead, setLead] = useState<ModelSelection>()
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [catalogError, setCatalogError] = useState<string>()
  const [catalogFailures, setCatalogFailures] = useState(0)
  const [providers, setProviders] = useState<readonly GameTeamProviderReadiness[]>([])
  const [providerError, setProviderError] = useState<string>()
  const [godot, setGodot] = useState<GameTeamGodotReadiness>()
  const [draft, setDraft] = useState<GameTeamTemplate>()
  const [versions, setVersions] = useState<readonly GameTeamTemplateVersion[]>([])
  const [dirty, setDirty] = useState(false)
  const [saveLabel, setSaveLabel] = useState('Team configuration')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [leadSelecting, setLeadSelecting] = useState(false)
  const [preflightRunning, setPreflightRunning] = useState(false)
  const [preflightChecks, setPreflightChecks] = useState<readonly ReadinessCheck[]>([])
  const [designPath, setDesignPath] = useState('game-design.json')
  const [actionState, setActionState] = useState<'idle' | 'starting' | 'started' | 'fallback' | 'error'>('idle')
  const [actionMessage, setActionMessage] = useState<string>()

  const loadDirectory = useCallback((): void => {
    setCatalogStatus('loading')
    setCatalogError(undefined)
    void Promise.all([sessions.models({ sessionId }), inspectProviders()]).then(([models, readiness]) => {
      if (!models.result.ok) throw new Error(`${models.result.error.code}: ${models.result.error.message}`)
      setGroups(models.result.value.groups)
      setLead(models.result.value.current)
      setCatalogFailures(models.result.value.failures.length)
      setProviders(readiness)
      setProviderError(undefined)
      setCatalogStatus('ready')
    }).catch((error: unknown) => {
      setCatalogError(String(error))
      setProviderError(String(error))
      setCatalogStatus('error')
    })
  }, [inspectProviders, sessionId, sessions])

  useEffect(() => { loadDirectory() }, [loadDirectory])
  useEffect(() => {
    if (settingsState.status !== 'ready' || settingsState.value === undefined || dirty) return
    setDraft(cloneGameTeamTemplate(settingsState.value.state.template))
    setVersions(settingsState.value.state.versions)
  }, [dirty, settingsState])

  const selected = ROLES.find(role => role.id === selectedRole)
  /* v8 ignore next -- selectedRole is closed over the exact static roster ids. */
  if (selected === undefined) throw new Error(`unknown game-team role: ${selectedRole}`)
  const profile = selectedRole === 'lead' || draft === undefined ? undefined : draft.roles[selectedRole]
  const taskPolicy = selectedRole === 'lead' || draft === undefined ? undefined : draft.workflow[selectedRole]
  const member = runtimeMember(runtime, selected)
  const fallbackEvent = selectedRole === 'lead' ? undefined : runtime?.fallbacks.find(value => value.role === selectedRole)

  const updateTemplate = (edit: (value: GameTeamTemplate) => void): void => {
    if (draft === undefined) return
    const next = cloneGameTeamTemplate(draft)
    edit(next)
    setDraft(next)
    setDirty(true)
    setSaveState('idle')
    setPreflightChecks([])
  }

  const chooseLead = (value: string): void => {
    const route = parseRoute(value)
    if (route === undefined) return
    setLeadSelecting(true)
    void sessions.selectModel({ sessionId, provider: route.provider, model: route.model }).then(({ result }) => {
      if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
      setLead(result.value.selected)
    }).catch((error: unknown) => {
      setCatalogError(String(error))
    }).finally(() => { setLeadSelecting(false) })
  }

  const commit = async (template: GameTeamTemplate, label: string): Promise<void> => {
    const saved: GameTeamTemplateVersion = {
      id: globalThis.crypto.randomUUID(),
      label: label.trim() || 'Team configuration',
      createdAt: Date.now(),
      template: cloneGameTeamTemplate(template),
    }
    const state = { template: cloneGameTeamTemplate(template), versions: [saved, ...versions].slice(0, 20) }
    setSaveState('saving')
    try {
      await settings.set('state', state)
      setDraft(cloneGameTeamTemplate(template))
      setVersions(state.versions)
      setDirty(false)
      setSaveState('saved')
    } catch {
      setSaveState('error')
      throw new Error('game-team settings write failed')
    }
  }

  const save = (): void => {
    if (draft === undefined) return
    void commit(draft, saveLabel).catch(() => undefined)
  }

  const permissionOptions = permissions?.options.filter(option => option.value !== 'custom') ?? []
  const checksFor = (
    readiness: readonly GameTeamProviderReadiness[],
    godotState: GameTeamGodotReadiness | undefined,
  ): ReadinessCheck[] => {
    const checks: ReadinessCheck[] = []
    if (draft === undefined) return [{ id: 'settings', level: 'error', label: t('check.settings'), detail: t('check.settings.missing') }]
    const workflow = workflowErrors(draft)
    checks.push({
      id: 'workflow',
      level: workflow.length === 0 ? 'pass' : 'error',
      label: t('check.workflow'),
      detail: workflow.length === 0 ? t('check.workflow.ok') : workflow.join(' '),
    })
    for (const role of GAME_TEAM_ROLE_KEYS) {
      const roleProfile = draft.roles[role]
      if (!roleProfile.enabled) continue
      const route = roleProfile.primary ?? lead
      if (route === undefined || !hasRoute(groups, route)) {
        checks.push({ id: `${role}-route`, level: 'error', label: `${t(`role.${role}`)} · ${t('route.primary')}`, detail: t('check.route.missing') })
        continue
      }
      const provider = readiness.find(value => value.provider === route.provider)
      checks.push({
        id: `${role}-credential`,
        level: provider?.active !== true || provider.credential === 'missing' ? 'error'
          : provider.credential === 'unknown' ? 'warning' : 'pass',
        label: `${t(`role.${role}`)} · ${t('check.credential')}`,
        detail: provider?.credential === 'missing' ? t('check.credential.missing')
          : provider?.active !== true ? t('check.provider.inactive')
            : provider.credential === 'unknown' ? t('check.credential.unknown') : t('check.credential.ok'),
      })
      const model = findModel(groups, route)
      checks.push({
        id: `${role}-budget`,
        level: model?.maxTokens === undefined ? 'warning' : roleProfile.maxTokens <= model.maxTokens ? 'pass' : 'error',
        label: `${t(`role.${role}`)} · ${t('check.budget')}`,
        detail: model?.maxTokens === undefined ? t('check.budget.unknown')
          : roleProfile.maxTokens <= model.maxTokens ? t('check.budget.ok')
            : t('check.budget.exceeded', { limit: model.maxTokens }),
      })
      if (roleProfile.requiresVision) {
        const modalities = model?.inputModalities
        checks.push({
          id: `${role}-vision`,
          level: modalities?.includes('image') === true ? 'pass' : modalities === undefined ? 'warning' : 'error',
          label: `${t(`role.${role}`)} · ${t('check.vision')}`,
          detail: modalities?.includes('image') === true ? t('check.vision.ok')
            : modalities === undefined ? t('check.vision.unknown') : t('check.vision.missing'),
        })
      }
      if (roleProfile.fallback !== undefined) {
        if (!hasRoute(groups, roleProfile.fallback)) {
          checks.push({ id: `${role}-fallback`, level: 'error', label: `${t(`role.${role}`)} · ${t('route.fallback')}`, detail: t('check.route.missing') })
        } else {
          const fallbackProvider = readiness.find(value => value.provider === roleProfile.fallback?.provider)
          checks.push({
            id: `${role}-fallback-credential`,
            level: fallbackProvider?.active !== true || fallbackProvider.credential === 'missing' ? 'error'
              : fallbackProvider.credential === 'unknown' ? 'warning' : 'pass',
            label: `${t(`role.${role}`)} · ${t('route.fallback')} · ${t('check.credential')}`,
            detail: fallbackProvider?.credential === 'missing' ? t('check.credential.missing')
              : fallbackProvider?.active !== true ? t('check.provider.inactive')
                : fallbackProvider.credential === 'unknown' ? t('check.credential.unknown') : t('check.credential.ok'),
          })
        }
      }
      if (roleProfile.permissionPreset !== '') {
        checks.push({
          id: `${role}-permission`,
          level: permissionOptions.some(option => option.value === roleProfile.permissionPreset) ? 'pass' : 'error',
          label: `${t(`role.${role}`)} · ${t('permission')}`,
          detail: permissionOptions.some(option => option.value === roleProfile.permissionPreset)
            ? t('check.permission.ok') : t('check.permission.missing'),
        })
      }
    }
    checks.push({
      id: 'godot',
      level: godotState === undefined ? 'warning' : godotState.ok ? 'pass' : 'error',
      label: t('check.godot'),
      detail: godotState?.message ?? t('check.godot.pending'),
    })
    return checks
  }

  const runPreflight = async (): Promise<readonly ReadinessCheck[]> => {
    setPreflightRunning(true)
    try {
      const [readiness, godotState] = await Promise.all([inspectProviders(), inspectGodot()])
      setProviders(readiness)
      setGodot(godotState)
      const checks = checksFor(readiness, godotState)
      setPreflightChecks(checks)
      return checks
    } catch (error: unknown) {
      const checks: ReadinessCheck[] = [{ id: 'host', level: 'error', label: t('check.host'), detail: String(error) }]
      setPreflightChecks(checks)
      return checks
    } finally {
      setPreflightRunning(false)
    }
  }

  const startTeam = (): void => {
    if (dirty) {
      setActionState('error')
      setActionMessage(t('start.saveFirst'))
      return
    }
    setActionState('starting')
    setActionMessage(undefined)
    void runPreflight().then(async (checks) => {
      if (checks.some(check => check.level === 'error')) {
        setActionState('error')
        setActionMessage(t('start.preflightFailed'))
        return
      }
      const result = await command(sessionId, `/game-team-start ${designPath.trim() || 'game-design.json'}`)
      if (!result.ok) throw new Error(result.message ?? 'game-team-start failed')
      setActionState('started')
      setActionMessage(t('start.accepted'))
    }).catch((error: unknown) => {
      setActionState('error')
      setActionMessage(String(error))
    })
  }

  const activateFallback = (): void => {
    if (selectedRole === 'lead') return
    setActionState('fallback')
    void command(sessionId, `/game-team-fallback ${selectedRole}`).then((result) => {
      if (!result.ok) throw new Error(result.message ?? 'fallback switch failed')
      setActionMessage(t('fallback.accepted'))
    }).catch((error: unknown) => {
      setActionState('error')
      setActionMessage(String(error))
    })
  }

  const assignedCount = useMemo(() => {
    if (draft === undefined) return lead === undefined ? 0 : 1
    return (lead === undefined ? 0 : 1) + GAME_TEAM_ROLE_KEYS.filter(role => draft.roles[role].primary !== undefined).length
  }, [draft, lead])

  if (settingsState.status === 'loading' || draft === undefined) {
    return <main className={css.root} data-game-team-view><div className={css.centerState}>{t('status.loading')}</div></main>
  }

  const selectedRoute = selectedRole === 'lead' ? lead : profile?.primary
  const selectedProvider = groups.find(group => group.id === selectedRoute?.provider)
  const selectedModel = selectedProvider?.models.find(model => model.id === selectedRoute?.model)
  const runtimeTasks = runtime?.tasks ?? []

  return <main className={css.root} data-game-team-view>
    <header className={css.toolbar}>
      <div className={css.traffic} aria-hidden><i /><i /><i /></div>
      <div className={css.heading}>
        <h1>{t('title')}</h1>
        <span>{draft.name}</span>
      </div>
      <div className={css.toolbarStatus}>
        <i data-state={preflightChecks.some(check => check.level === 'error') ? 'error' : dirty ? 'warning' : 'ready'} />
        {dirty ? t('status.unsaved') : t('status.ready')}
      </div>
    </header>

    <nav className={css.modeRail} aria-label={t('sections')}>
      {(['roles', 'workflow', 'preflight', 'versions'] as const).map((value, index) => <button
        type="button" key={value} className={section === value ? css.modeActive : ''} onClick={() =>{  setSection(value) }}
      ><span>{String(index + 1).padStart(2, '0')}</span>{t(`section.${value}`)}</button>)}
    </nav>

    <div className={css.workspace}>
      <aside className={css.roster}>
        <div className={css.panelLabel}><span>{t('roles')}</span><b>{assignedCount}/6</b></div>
        {ROLES.map((role) => {
          const live = runtimeMember(runtime, role)
          const roleEnabled = role.id === 'lead' || draft.roles[role.id].enabled
          return <button
            type="button" key={role.id} className={selectedRole === role.id ? css.roleActive : ''}
            onClick={() =>{  setSelectedRole(role.id) }} aria-label={`${t(role.name)} ${t(role.detail)}`}
          >
            <span className={css.roleIndex}>{role.index}</span>
            <span className={css.roleCopy}><strong>{t(role.name)}</strong><small>{t(role.detail)}</small></span>
            <i className={css.roleLamp} data-state={live?.phase ?? (roleEnabled ? 'waiting' : 'disabled')} />
          </button>
        })}
      </aside>

      <section className={css.inspector} aria-label={t(`section.${section}`)}>
        {section === 'roles' ? <>
          <div className={css.inspectorHead}>
            <div><span>{selected.index} / {t(selected.name)}</span><h2>{t('assignment')}</h2></div>
            <div className={css.coverage}><span>{t('summary')}</span><strong>{t('summary.value', { count: assignedCount })}</strong></div>
          </div>
          {selectedRole === 'lead' ? <div className={css.formGrid}>
            <label className={css.wide}><span>{t('route.primary')}</span><select
              aria-label={t('route.primary')} value={lead === undefined ? '' : routeValue(lead)}
              disabled={catalogStatus !== 'ready' || leadSelecting}
              onChange={(event) => { chooseLead(event.target.value) }}
            ><RouteOptions groups={groups} current={lead} empty={t('route.unassigned')} /></select></label>
            <p className={css.helper}>{t('lead.live')}</p>
          </div> : profile === undefined ? null : <div className={css.formGrid}>
            <label><span>{t('route.primary')}</span><select
              aria-label={t('route.primary')}
              value={profile.primary === undefined ? '' : routeValue(profile.primary)}
              onChange={(event) => {
                const value = parseRoute(event.target.value)
                updateTemplate((template) => {
                  if (value === undefined) delete template.roles[selectedRole].primary
                  else template.roles[selectedRole].primary = value
                })
              }}><RouteOptions groups={groups} current={profile.primary} empty={t('route.inherit')} /></select></label>
            <label><span>{t('route.fallback')}</span><select
              aria-label={t('route.fallback')}
              value={profile.fallback === undefined ? '' : routeValue(profile.fallback)}
              onChange={(event) => {
                const value = parseRoute(event.target.value)
                updateTemplate((template) => {
                  if (value === undefined) delete template.roles[selectedRole].fallback
                  else template.roles[selectedRole].fallback = value
                })
              }}><RouteOptions groups={groups} current={profile.fallback} empty={t('route.none')} /></select></label>
            <label><span>{t('budget')}</span><input
              type="number" min={1} max={1_000_000} value={profile.maxTokens}
              onChange={(event) => {
                updateTemplate((template) => { template.roles[selectedRole].maxTokens = Number(event.target.value) })
              }}
            /></label>
            <label><span>{t('permission')}</span><select
              value={profile.permissionPreset}
              onChange={(event) => {
                updateTemplate((template) => { template.roles[selectedRole].permissionPreset = event.target.value })
              }}
            >
              <option value="">{t('permission.inherit')}</option>
              {profile.permissionPreset !== '' && !permissionOptions.some(option => option.value === profile.permissionPreset)
                ? <option value={profile.permissionPreset}>{profile.permissionPreset}</option> : null}
              {permissionOptions.map(option => <option key={option.value} value={option.value}>{option.name}</option>)}
            </select></label>
            <label className={css.toggleRow}><input
              type="checkbox" checked={profile.requiresVision}
              onChange={(event) => {
                updateTemplate((template) => { template.roles[selectedRole].requiresVision = event.target.checked })
              }}
            /><span>{t('vision.required')}</span></label>
            <label className={css.toggleRow}><input
              type="checkbox" checked={profile.enabled} disabled={selectedRole === 'design' || selectedRole === 'release'}
              onChange={(event) => {
                updateTemplate((template) => { template.roles[selectedRole].enabled = event.target.checked })
              }}
            /><span>{t('role.enabled')}</span></label>
            <p className={css.helper}>{t('child.next')}</p>
            {profile.fallback === undefined ? null : <button type="button" className={css.secondaryButton} disabled={member?.phase !== 'active'} onClick={activateFallback}>{t('fallback.activate')}</button>}
          </div>}
          <div className={css.readout}>
            <div><span>{t('provider')}</span><strong>{selectedRoute?.provider ?? t('route.inherit')}</strong></div>
            <div><span>{t('model')}</span><strong>{selectedModel?.name ?? selectedRoute?.model ?? t('route.inherit')}</strong></div>
            <div><span>{t('runtime')}</span><strong>{member?.phase ?? (selectedRole === 'lead' ? t('runtime.lead') : t('runtime.notStarted'))}</strong></div>
            <div><span>{t('fallback.state')}</span><strong>{fallbackEvent === undefined ? t('fallback.standby') : `${fallbackEvent.route.provider}/${fallbackEvent.route.model}`}</strong></div>
          </div>
        </> : null}

        {section === 'workflow' ? <>
          <div className={css.inspectorHead}><div><span>{t('workflow')}</span><h2>{t('workflow.title')}</h2></div></div>
          {selectedRole === 'lead' || taskPolicy === undefined ? <p className={css.emptyCopy}>{t('workflow.selectRole')}</p> : <div className={css.workflowEditor}>
            <fieldset><legend>{t('workflow.dependencies')}</legend>{GAME_TEAM_ROLE_KEYS
              .filter(role => role !== selectedRole)
              .map(role => <label key={role}>
                <input type="checkbox" checked={taskPolicy.blockedBy.includes(role)} onChange={(event) => {
                  updateTemplate((template) => {
                    const blockedBy = template.workflow[selectedRole].blockedBy.filter(value => value !== role)
                    if (event.target.checked) blockedBy.push(role)
                    template.workflow[selectedRole].blockedBy = blockedBy
                  })
                }} /><span>{t(`role.${role}`)}</span>
              </label>)}</fieldset>
            <label><span>{t('workflow.scopes')}</span><input
              value={taskPolicy.writeScopes.join(', ')}
              onChange={(event) => {
                updateTemplate((template) => {
                  template.workflow[selectedRole].writeScopes = event.target.value.split(',').map(value => value.trim()).filter(Boolean)
                })
              }}
            /></label>
            {workflowErrors(draft).map(error => <p className={css.inlineError} key={error}>{error}</p>)}
          </div>}
        </> : null}

        {section === 'preflight' ? <>
          <div className={css.inspectorHead}><div><span>{t('preflight')}</span><h2>{t('preflight.title')}</h2></div></div>
          <div className={css.startBar}>
            <label><span>{t('design.path')}</span><input
              value={designPath}
              onChange={(event) => { setDesignPath(event.target.value) }}
            /></label>
            <button type="button" className={css.secondaryButton} disabled={preflightRunning} onClick={() => { void runPreflight() }}>{preflightRunning ? t('preflight.running') : t('preflight.run')}</button>
            <button type="button" className={css.primaryButton} disabled={preflightRunning || actionState === 'starting'} onClick={startTeam}>{actionState === 'starting' ? t('start.running') : t('start')}</button>
          </div>
          <div className={css.checkList}>{(
            preflightChecks.length === 0 ? checksFor(providers, godot) : preflightChecks
          ).map(check => <article key={check.id} data-level={check.level}>
            <i /><div><strong>{check.label}</strong><p>{check.detail}</p></div><span>{t(`check.${check.level}`)}</span>
          </article>)}</div>
          {actionMessage === undefined ? null : <p className={actionState === 'error' ? css.inlineError : css.inlineSuccess}>{actionMessage}</p>}
        </> : null}

        {section === 'versions' ? <>
          <div className={css.inspectorHead}><div><span>{t('versions')}</span><h2>{t('versions.title')}</h2></div></div>
          <div className={css.versionSave}>
            <label><span>{t('template.name')}</span><input
              value={draft.name}
              onChange={(event) => { updateTemplate((template) => { template.name = event.target.value }) }}
            /></label>
            <label><span>{t('version.label')}</span><input
              value={saveLabel}
              onChange={(event) => { setSaveLabel(event.target.value) }}
            /></label>
            <button type="button" className={css.primaryButton} disabled={!dirty || !settingsState.writable || saveState === 'saving'} onClick={save}>{saveState === 'saving' ? t('saving') : t('save')}</button>
          </div>
          <div className={css.versionList}>{versions.length === 0 ? <p className={css.emptyCopy}>{t('versions.empty')}</p> : versions.map(version => <article key={version.id}>
            <div><strong>{version.label}</strong><span>{new Date(version.createdAt).toLocaleString()}</span></div>
            <p>{t('version.changes', { count: changedFields(version.template, draft) })}</p>
            <button type="button" onClick={() => { void commit(version.template, `Rollback · ${version.label}`).catch(() => undefined) }}>{t('version.rollback')}</button>
          </article>)}</div>
        </> : null}

        {catalogFailures > 0 ? <p className={css.inlineWarning}>{t('catalog.failures')}</p> : null}
        {catalogError === undefined && providerError === undefined
          ? null : <p className={css.inlineError}>{catalogError ?? providerError}</p>}
        {settingsState.status === 'unavailable' ? <p className={css.inlineError}>{t('settings.unavailable')}</p> : null}
        {!settingsState.writable ? <p className={css.inlineWarning}>{t('settings.readonly')}</p> : null}
      </section>

      <aside className={css.statusRail} aria-label={t('runtime.status')}>
        <div className={css.panelLabel}><span>{t('runtime.status')}</span><b>{runtime?.tasks.length ?? 0}</b></div>
        {runtimeTasks.length === 0 ? <p className={css.emptyCopy}>{t('runtime.empty')}</p> : runtimeTasks.map((task, index) => <article key={task.id}>
          <span>{String(index + 1).padStart(2, '0')}</span>
          <div><strong>{task.subject.replace('game-dev/v1: ', '')}</strong><small>{task.ownerName ?? t('runtime.unowned')}</small></div>
          <i data-state={task.status} />
        </article>)}
        <div className={css.runtimeSummary}>
          <span>{t('runtime.members')}</span><strong>
            {runtime?.members.filter(value => value.phase === 'active').length ?? 0}
            {' / '}
            {GAME_TEAM_ROLE_KEYS.filter(role => draft.roles[role].enabled).length}
          </strong>
        </div>
      </aside>
    </div>

    <footer className={css.saveDock}>
      <span>{saveState === 'saved' ? t('saved') : saveState === 'error' ? t('save.error') : dirty ? t('status.unsaved') : t('status.synced')}</span>
      <button type="button" disabled={!dirty || !settingsState.writable || saveState === 'saving'} onClick={save}>{saveState === 'saving' ? t('saving') : t('save')}</button>
    </footer>
  </main>
}
