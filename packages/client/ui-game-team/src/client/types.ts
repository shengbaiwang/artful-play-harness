/** Client-owned wire narrowing for game-team settings and runtime projection values. */

/** Durable Host settings namespace. */
export const GAME_TEAM_SETTINGS_NAMESPACE = 'game-team'

/** Stable derived-role keys. */
export const GAME_TEAM_ROLE_KEYS = ['design', 'gameplay', 'art', 'qa', 'release'] as const

/** Configurable derived role. */
export type GameTeamChildRole = typeof GAME_TEAM_ROLE_KEYS[number]

/** One registered LLM route. */
export interface GameTeamModelRoute {
  /** Registered provider id. */
  provider: string
  /** Provider-local model id. */
  model: string
}

/** Runtime controls sampled when a missing teammate is created. */
export interface GameTeamRoleProfile {
  /** Primary route; omission inherits the Lead route. */
  primary?: GameTeamModelRoute
  /** Route activated after failure or an explicit switch. */
  fallback?: GameTeamModelRoute
  /** Per-request output-token limit. */
  maxTokens: number
  /** Preset pinned before a missing teammate starts; empty inherits the deployment default. */
  permissionPreset: string
  /** Whether startup requires advertised image-input support. */
  requiresVision: boolean
  /** Whether bootstrap includes this role and its task. */
  enabled: boolean
}

/** Editable task policy for one role. */
export interface GameTeamWorkflowTask {
  /** Role tasks that must complete first. */
  blockedBy: GameTeamChildRole[]
  /** Advisory project-relative write scopes. */
  writeScopes: string[]
}

/** Reusable role and workflow template. */
export interface GameTeamTemplate {
  /** Human-readable reusable template name. */
  name: string
  /** Complete execution profile for every derived role. */
  roles: Record<GameTeamChildRole, GameTeamRoleProfile>
  /** Complete task policy for every derived role. */
  workflow: Record<GameTeamChildRole, GameTeamWorkflowTask>
}

/** Immutable configuration snapshot. */
export interface GameTeamTemplateVersion {
  /** Stable browser-generated version identity. */
  id: string
  /** User-supplied save or rollback label. */
  label: string
  /** Epoch milliseconds at which the version was committed. */
  createdAt: number
  /** Detached configuration snapshot. */
  template: GameTeamTemplate
}

/** One atomic active-template and history value. */
export interface GameTeamConfigurationState {
  /** Template sampled by future bootstrap and fallback operations. */
  template: GameTeamTemplate
  /** Newest-first bounded history. */
  versions: GameTeamTemplateVersion[]
}

/** Settings value projected by the Host. */
export interface GameTeamSettings {
  /** Atomic active-template and history value. */
  state: GameTeamConfigurationState
}

/** One role's latest fallback activation. */
export interface GameTeamFallbackView {
  /** Role whose route changed. */
  role: GameTeamChildRole
  /** Active override route. */
  route: GameTeamModelRoute
  /** Activation source. */
  reason: 'request-error' | 'manual'
  /** Adapter failure code when automatic fallback handled a request error. */
  failureCode?: string
}

/** One game-development roster member projected from Agent Teams. */
export interface GameTeamRuntimeMember {
  /** Durable Session and Team member id. */
  id: string
  /** Stable role-specific roster name. */
  name: string
  /** Durable provisioning lifecycle phase. */
  phase: 'provisioning' | 'active' | 'failed'
  /** Provisioning failure diagnostic. */
  error?: string
}

/** One game-development DAG task projected from Agent Teams. */
export interface GameTeamRuntimeTask {
  /** Durable Team-local task id. */
  id: string
  /** Stable task subject. */
  subject: string
  /** Current task lifecycle status. */
  status: 'pending' | 'in_progress' | 'completed'
  /** Current owner's stable roster name. */
  ownerName?: string
  /** Blocking durable task ids. */
  blockedBy: string[]
  /** Whether the pending task can be claimed now. */
  ready: boolean
}

/** Agent Teams roster and task DAG projected from the Lead Session. */
export interface GameTeamRuntimeView {
  /** Game-development roster members. */
  members: GameTeamRuntimeMember[]
  /** Game-development primary tasks. */
  tasks: GameTeamRuntimeTask[]
  /** Latest route override for each role. */
  fallbacks: GameTeamFallbackView[]
}

/** Provider configuration and credential readiness used by startup checks. */
export interface GameTeamProviderReadiness {
  /** Registered provider route id. */
  provider: string
  /** Whether an adapter currently serves the route. */
  active: boolean
  /** Credential readiness inferred from provider settings metadata. */
  credential: 'configured' | 'missing' | 'not-required' | 'unknown'
}

/** Result of the Godot build-connection probe. */
export interface GameTeamGodotReadiness {
  /** Whether the real Godot Web export probe completed successfully. */
  ok: boolean
  /** User-facing probe result. */
  message: string
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Agent Teams roster, task DAG, and latest fallback activations for the Lead Session. */
    gameTeam: GameTeamRuntimeView
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function route(value: unknown): GameTeamModelRoute | undefined {
  const candidate = record(value)
  if (candidate === undefined) return undefined
  return typeof candidate.provider === 'string' && candidate.provider.length > 0
    && typeof candidate.model === 'string' && candidate.model.length > 0
    ? { provider: candidate.provider, model: candidate.model }
    : undefined
}

function roleProfile(value: unknown): GameTeamRoleProfile | undefined {
  const candidate = record(value)
  if (candidate === undefined) return undefined
  const primary = candidate.primary === undefined ? undefined : route(candidate.primary)
  const fallback = candidate.fallback === undefined ? undefined : route(candidate.fallback)
  if ((candidate.primary !== undefined && primary === undefined)
    || (candidate.fallback !== undefined && fallback === undefined)
    || typeof candidate.maxTokens !== 'number' || !Number.isSafeInteger(candidate.maxTokens) || candidate.maxTokens <= 0
    || typeof candidate.permissionPreset !== 'string'
    || typeof candidate.requiresVision !== 'boolean'
    || typeof candidate.enabled !== 'boolean') return undefined
  return {
    ...primary === undefined ? {} : { primary },
    ...fallback === undefined ? {} : { fallback },
    maxTokens: candidate.maxTokens,
    permissionPreset: candidate.permissionPreset,
    requiresVision: candidate.requiresVision,
    enabled: candidate.enabled,
  }
}

function workflowTask(value: unknown): GameTeamWorkflowTask | undefined {
  const candidate = record(value)
  if (candidate === undefined || !Array.isArray(candidate.blockedBy) || !Array.isArray(candidate.writeScopes)) return undefined
  const blockedBy = candidate.blockedBy.map((value: unknown) => value)
  const writeScopes = candidate.writeScopes.map((value: unknown) => value)
  if (!blockedBy.every((value): value is GameTeamChildRole =>
    typeof value === 'string' && GAME_TEAM_ROLE_KEYS.includes(value as GameTeamChildRole))) return undefined
  if (!writeScopes.every((value): value is string => typeof value === 'string' && value.length > 0)) return undefined
  return { blockedBy, writeScopes }
}

function template(value: unknown): GameTeamTemplate | undefined {
  const candidate = record(value)
  const rolesValue = record(candidate?.roles)
  const workflowValue = record(candidate?.workflow)
  if (candidate === undefined || typeof candidate.name !== 'string' || candidate.name.length === 0
    || rolesValue === undefined || workflowValue === undefined) return undefined
  const roles = {} as Record<GameTeamChildRole, GameTeamRoleProfile>
  const workflow = {} as Record<GameTeamChildRole, GameTeamWorkflowTask>
  for (const key of GAME_TEAM_ROLE_KEYS) {
    const decodedRole = roleProfile(rolesValue[key])
    const decodedTask = workflowTask(workflowValue[key])
    if (decodedRole === undefined || decodedTask === undefined) return undefined
    roles[key] = decodedRole
    workflow[key] = decodedTask
  }
  return { name: candidate.name, roles, workflow }
}

/**
 * Narrow an untrusted settings mirror value.
 * @param value - Projected value returned by the settings API.
 * @returns The recognized game-team settings, or `undefined` when invalid.
 */
export function decodeGameTeamSettings(value: unknown): GameTeamSettings | undefined {
  const root = record(value)
  const state = record(root?.state)
  const active = template(state?.template)
  if (root === undefined || state === undefined || active === undefined || !Array.isArray(state.versions)) return undefined
  const versions: GameTeamTemplateVersion[] = []
  for (const value of state.versions) {
    const candidate = record(value)
    const saved = template(candidate?.template)
    if (candidate === undefined || saved === undefined || typeof candidate.id !== 'string' || candidate.id.length === 0
      || typeof candidate.label !== 'string' || candidate.label.length === 0
      || typeof candidate.createdAt !== 'number' || !Number.isSafeInteger(candidate.createdAt) || candidate.createdAt < 0) return undefined
    versions.push({ id: candidate.id, label: candidate.label, createdAt: candidate.createdAt, template: saved })
  }
  return { state: { template: active, versions } }
}

/**
 * Narrow the Agent Teams projection rendered by the workbench.
 * @param value - Host-computed projection value.
 * @returns Runtime roster and task DAG, or `undefined` when absent or invalid.
 */
export function decodeGameTeamRuntime(value: unknown): GameTeamRuntimeView | undefined {
  const root = record(value)
  if (root === undefined || !Array.isArray(root.members) || !Array.isArray(root.tasks) || !Array.isArray(root.fallbacks)) return undefined
  const members: GameTeamRuntimeView['members'] = []
  for (const value of root.members) {
    const candidate = record(value)
    if (candidate === undefined || typeof candidate.id !== 'string' || typeof candidate.name !== 'string'
      || !['provisioning', 'active', 'failed'].includes(String(candidate.phase))
      || (candidate.error !== undefined && typeof candidate.error !== 'string')) return undefined
    members.push({
      id: candidate.id,
      name: candidate.name,
      phase: candidate.phase as 'provisioning' | 'active' | 'failed',
      ...candidate.error === undefined ? {} : { error: candidate.error },
    })
  }
  const tasks: GameTeamRuntimeView['tasks'] = []
  for (const value of root.tasks) {
    const candidate = record(value)
    if (candidate === undefined || typeof candidate.id !== 'string' || typeof candidate.subject !== 'string'
      || !['pending', 'in_progress', 'completed'].includes(String(candidate.status))
      || (candidate.ownerName !== undefined && typeof candidate.ownerName !== 'string')
      || !Array.isArray(candidate.blockedBy) || !candidate.blockedBy.every(value => typeof value === 'string')
      || typeof candidate.ready !== 'boolean') return undefined
    tasks.push({
      id: candidate.id,
      subject: candidate.subject,
      status: candidate.status as 'pending' | 'in_progress' | 'completed',
      ...candidate.ownerName === undefined ? {} : { ownerName: candidate.ownerName },
      blockedBy: [...candidate.blockedBy] as string[],
      ready: candidate.ready,
    })
  }
  const fallbacks: GameTeamFallbackView[] = []
  for (const value of root.fallbacks) {
    const candidate = record(value)
    const decodedRoute = route(candidate?.route)
    if (candidate === undefined || decodedRoute === undefined
      || !GAME_TEAM_ROLE_KEYS.includes(candidate.role as GameTeamChildRole)
      || !['request-error', 'manual'].includes(String(candidate.reason))
      || (candidate.failureCode !== undefined && typeof candidate.failureCode !== 'string')) return undefined
    fallbacks.push({
      role: candidate.role as GameTeamChildRole,
      route: decodedRoute,
      reason: candidate.reason as 'request-error' | 'manual',
      ...candidate.failureCode === undefined ? {} : { failureCode: candidate.failureCode },
    })
  }
  return { members, tasks, fallbacks }
}

/**
 * Deep-copy one template before editing or version retention.
 * @param value - Template to detach.
 * @returns JSON-equivalent detached template.
 */
export function cloneGameTeamTemplate(value: GameTeamTemplate): GameTeamTemplate {
  return structuredClone(value)
}
