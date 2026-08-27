/** Durable game-team template, role execution, and workflow configuration. */

import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import z from '@deepseek-ai/schemastery'

/** Stable role keys shared by settings, task templates, and the Team workbench. */
export const GAME_TEAM_ROLE_KEYS = ['design', 'gameplay', 'art', 'qa', 'release'] as const

/** One configurable game-development child role. */
export type GameTeamRoleKey = typeof GAME_TEAM_ROLE_KEYS[number]

/** LLM route selected for one game-development role. */
export interface GameTeamModelRoute {
  /** Registered LLM adapter route. */
  provider: string
  /** Provider-owned model id. */
  model: string
}

/** Runtime controls applied when one missing teammate is created. */
export interface GameTeamRoleProfile {
  /** Primary route; omission inherits the Lead route. */
  primary?: GameTeamModelRoute
  /** Route activated automatically after a terminal model request failure. */
  fallback?: GameTeamModelRoute
  /** Per-request output-token limit inherited by the child Agent. */
  maxTokens: number
  /** Permission preset pinned before the child starts; empty inherits the deployment default. */
  permissionPreset: string
  /** Whether startup requires image input support on the effective primary route. */
  requiresVision: boolean
  /** Disabled roles remain visible but are omitted from bootstrap. */
  enabled: boolean
}

/** Editable dependency and write-scope policy for one role's primary task. */
export interface GameTeamWorkflowTask {
  /** Role tasks that must complete first. */
  blockedBy: GameTeamRoleKey[]
  /** Advisory project-relative write scopes. */
  writeScopes: string[]
}

/** Reusable team configuration independent of one game's genre. */
export interface GameTeamTemplate {
  /** Human-readable template name. */
  name: string
  /** Complete execution profile for each derived role. */
  roles: Record<GameTeamRoleKey, GameTeamRoleProfile>
  /** Complete dependency and write-scope policy for each role. */
  workflow: Record<GameTeamRoleKey, GameTeamWorkflowTask>
}

/** Immutable saved configuration snapshot used for comparison and rollback. */
export interface GameTeamTemplateVersion {
  /** Browser-generated stable version identity. */
  id: string
  /** Human-readable save label. */
  label: string
  /** Epoch milliseconds at which the snapshot was saved. */
  createdAt: number
  /** Detached template value restored by rollback. */
  template: GameTeamTemplate
}

/** Atomically replaced active template and bounded history. */
export interface GameTeamConfigurationState {
  /** Configuration sampled by future bootstrap and fallback operations. */
  template: GameTeamTemplate
  /** Newest-first bounded configuration history. */
  versions: GameTeamTemplateVersion[]
}

/** Resolved user-settings section for game-development teams. */
export interface GameTeamSettings {
  /** One atomic value so save and rollback cannot split active state from history. */
  state: GameTeamConfigurationState
}

declare module '@deepseek-ai/dsh-agent' {
  interface AgentOptions {
    /** Optional game-team route activated by the owning Consumer after primary failure. */
    gameTeamFallback?: GameTeamModelRoute
  }
}

const ModelRouteSchema: z<GameTeamModelRoute> = z.object({
  provider: z.string().min(1).max(200).required(),
  model: z.string().min(1).max(200).required(),
})

const RoleProfileSchema: z<GameTeamRoleProfile> = z.object({
  primary: ModelRouteSchema.default(undefined as unknown as GameTeamModelRoute),
  fallback: ModelRouteSchema.default(undefined as unknown as GameTeamModelRoute),
  maxTokens: z.natural().min(1).max(1_000_000).default(32_768),
  permissionPreset: z.string().max(200).default(''),
  requiresVision: z.boolean().default(false),
  enabled: z.boolean().default(true),
})

const WorkflowTaskSchema: z<GameTeamWorkflowTask> = z.object({
  blockedBy: z.array(z.union([...GAME_TEAM_ROLE_KEYS])).default([]),
  writeScopes: z.array(z.string().min(1).max(500)).default([]),
})

const RoleProfilesSchema = z.object(Object.fromEntries(
  GAME_TEAM_ROLE_KEYS.map(role => [role, RoleProfileSchema.required()]),
) as Record<GameTeamRoleKey, z<GameTeamRoleProfile>>) as z<Record<GameTeamRoleKey, GameTeamRoleProfile>>

const WorkflowSchema = z.object(Object.fromEntries(
  GAME_TEAM_ROLE_KEYS.map(role => [role, WorkflowTaskSchema.required()]),
) as Record<GameTeamRoleKey, z<GameTeamWorkflowTask>>) as z<Record<GameTeamRoleKey, GameTeamWorkflowTask>>

/** Base template composed when no user layer overrides the Team workbench. */
export const DEFAULT_GAME_TEAM_TEMPLATE: GameTeamTemplate = {
  name: 'Universal game team',
  roles: {
    design: { maxTokens: 32_768, permissionPreset: '', requiresVision: false, enabled: true },
    gameplay: { maxTokens: 32_768, permissionPreset: '', requiresVision: false, enabled: true },
    art: { maxTokens: 32_768, permissionPreset: '', requiresVision: true, enabled: true },
    qa: { maxTokens: 16_384, permissionPreset: '', requiresVision: false, enabled: true },
    release: { maxTokens: 16_384, permissionPreset: '', requiresVision: false, enabled: true },
  },
  workflow: {
    design: { blockedBy: [], writeScopes: ['game-design.json', 'design'] },
    gameplay: { blockedBy: ['design'], writeScopes: ['scripts', 'scenes'] },
    art: { blockedBy: ['design'], writeScopes: ['assets', 'audio', 'ui'] },
    qa: { blockedBy: ['gameplay', 'art'], writeScopes: ['tests', 'evidence'] },
    release: { blockedBy: ['qa'], writeScopes: ['deliverables'] },
  },
}

/** Reusable template schema shared by Loader defaults and durable Settings. */
export const GameTeamTemplateSchema: z<GameTeamTemplate> = z.object({
  name: z.string().min(1).max(200).required(),
  roles: RoleProfilesSchema.required(),
  workflow: WorkflowSchema.required(),
})

const TemplateVersionSchema: z<GameTeamTemplateVersion> = z.object({
  id: z.string().min(1).max(200).required(),
  label: z.string().min(1).max(200).required(),
  createdAt: z.natural().max(Number.MAX_SAFE_INTEGER).required(),
  template: GameTeamTemplateSchema.required(),
})

/** Settings schema shared with the browser workbench wire value. */
export const GameTeamSettingsSchema: z<GameTeamSettings> = z.object({
  state: z.object({
    template: GameTeamTemplateSchema.default(DEFAULT_GAME_TEAM_TEMPLATE),
    versions: z.array(TemplateVersionSchema).max(20).default([]),
  }).default({ template: DEFAULT_GAME_TEAM_TEMPLATE, versions: [] }),
})

/**
 * Build child Agent options from one complete role profile.
 * @param profile - Role configuration sampled at creation time.
 * @returns Agent options, inheriting the Lead route when primary is absent.
 */
export function roleAgentOptions(profile: GameTeamRoleProfile): AgentOptions {
  return {
    ...profile.primary,
    maxTokens: profile.maxTokens,
    ...profile.permissionPreset === '' ? {} : { permissionPreset: profile.permissionPreset },
    ...profile.fallback === undefined ? {} : { gameTeamFallback: profile.fallback },
  }
}

/**
 * Return enabled roles in dependency order and reject an invalid editable DAG.
 * @param template - Complete team template.
 * @returns Enabled role keys ordered before every dependent role.
 */
export function orderedEnabledRoles(template: GameTeamTemplate): GameTeamRoleKey[] {
  if (!template.roles.design.enabled) throw new Error('game-team design role cannot be disabled')
  if (!template.roles.release.enabled) throw new Error('game-team release role cannot be disabled')
  const enabled = new Set(GAME_TEAM_ROLE_KEYS.filter(role => template.roles[role].enabled))
  const visited = new Set<GameTeamRoleKey>()
  const visiting = new Set<GameTeamRoleKey>()
  const order: GameTeamRoleKey[] = []
  const visit = (role: GameTeamRoleKey): void => {
    if (!enabled.has(role) || visited.has(role)) return
    if (visiting.has(role)) throw new Error(`game-team workflow contains a dependency cycle at ${role}`)
    visiting.add(role)
    const seen = new Set<GameTeamRoleKey>()
    for (const blocker of template.workflow[role].blockedBy) {
      if (seen.has(blocker)) throw new Error(`game-team workflow repeats blocker ${blocker} for ${role}`)
      if (!enabled.has(blocker)) throw new Error(`enabled role ${role} depends on disabled role ${blocker}`)
      seen.add(blocker)
      visit(blocker)
    }
    visiting.delete(role)
    visited.add(role)
    order.push(role)
  }
  for (const role of GAME_TEAM_ROLE_KEYS) visit(role)
  return order
}
