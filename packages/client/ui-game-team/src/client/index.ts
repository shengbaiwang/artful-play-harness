/** Browser registration and Host-readiness adapters for the Agent Team workbench. */

import type { ConnectionHandle, IApiClient, SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  SettingsDescribeFace, SettingsSchemaService,
} from '@deepseek-ai/dsh-client-ui-settings/client'
import { TeamWorkbench } from './TeamWorkbench.tsx'
import { en, NS, zh } from './locales.ts'
import {
  decodeGameTeamSettings,
  GAME_TEAM_SETTINGS_NAMESPACE,
  type GameTeamGodotReadiness,
  type GameTeamProviderReadiness,
  type GameTeamSettings,
} from './types.ts'

/** Browser services required by the Team workbench. */
export const inject = ['slots', 'locale', 'connection', 'sessions', 'settingsScope', 'settingsSchema']

type ProviderApi = Pick<IApiClient, 'credentials' | 'llm'>
type SchemaReads = Pick<SettingsSchemaService, 'getPath'>

/**
 * Join the provider directory, settings mirror, and named credentials for startup checks.
 * @param api - LLM and credentials wire faces.
 * @param describe - Shared settings mirror.
 * @param schema - Settings-owned path reader.
 * @returns Provider activation and credential readiness rows.
 */
export async function inspectGameTeamProviders(
  api: ProviderApi,
  describe: SettingsDescribeFace,
  schema: SchemaReads,
): Promise<GameTeamProviderReadiness[]> {
  await describe.ensure()
  const [providersResponse, mirrored] = await Promise.all([
    api.llm.providers({}),
    Promise.resolve(describe.getSnapshot()),
  ])
  if (!providersResponse.result.ok) throw new Error(providersResponse.result.error.message)
  if (mirrored.view === undefined) throw new Error(mirrored.error ?? 'settings are unavailable')
  const namespaces = new Map(mirrored.view.namespaces.map(view => [view.ns, view]))
  const referenced = new Map<string, string>()
  for (const entry of providersResponse.result.value.providers) {
    const namespace = namespaces.get(entry.settingsNs)
    const profile = namespace === undefined ? undefined : schema.getPath(namespace.value, entry.settingsPath)
    const ref = typeof profile === 'object' && profile !== null
      ? (profile as { apiKeyEnv?: unknown }).apiKeyEnv
      : undefined
    if (typeof ref === 'string' && ref.length > 0) referenced.set(entry.provider, ref)
  }
  const refs = [...new Set(referenced.values())]
  let credentials: Record<string, { configured: boolean }> = {}
  if (refs.length > 0) {
    const response = await api.credentials.describe({ refs })
    if (!response.result.ok) throw new Error(response.result.error.message)
    credentials = response.result.value.credentials
  }
  return providersResponse.result.value.providers.map((entry) => {
    const ref = referenced.get(entry.provider)
    const namespaceKnown = entry.settingsNs === '' || namespaces.has(entry.settingsNs)
    return {
      provider: entry.provider,
      active: entry.active,
      credential: ref === undefined
        ? namespaceKnown ? 'not-required' as const : 'unknown' as const
        : credentials[ref]?.configured === true ? 'configured' as const : 'missing' as const,
    }
  })
}

/**
 * Ask the mounted Godot adapter to perform its real build probe.
 * @param fetcher - Browser fetch implementation.
 * @returns Build-connection readiness without exposing adapter response internals.
 */
export async function inspectGodotConnection(
  fetcher: typeof fetch = fetch,
): Promise<GameTeamGodotReadiness> {
  try {
    const response = await fetcher('/game-preview/build', { method: 'POST' })
    const value = await response.json() as { ok?: unknown; message?: unknown; code?: unknown }
    if (response.ok && value.ok === true) return { ok: true, message: 'Godot Web export completed.' }
    const message = typeof value.message === 'string' ? value.message : `HTTP ${String(response.status)}`
    return { ok: false, message }
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Register the Team conversation view and its settings, projection, and command faces.
 * @param ctx - browser root context.
 */
export function apply(ctx: ClientContext): void {
  const { api } = ctx.get('connection') as ConnectionHandle
  const settings = ctx.settingsScope.bind<GameTeamSettings>({
    namespace: GAME_TEAM_SETTINGS_NAMESPACE,
    decode: decodeGameTeamSettings,
  })
  const describe = ctx.settingsScope.describe()
  const schema = ctx.settingsSchema
  const command = async (sessionId: SessionId, line: string): Promise<{ ok: boolean; message?: string }> => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return { ok: false, message: 'Session is not open.' }
    const result = await binding.session.command(line)
    if (!result.ok) return { ok: false, message: result.error.message }
    return result.value.matched ? { ok: true } : { ok: false, message: 'Command is not available in this composition.' }
  }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-game-team: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'team',
    order: 15,
    locale: NS,
    label: () => t('view.team'),
    inject: () => ({
      sessions: api.sessions,
      settings,
      inspectProviders: () => inspectGameTeamProviders(api, describe, schema),
      inspectGodot: () => inspectGodotConnection(),
      command,
    }),
  }, TeamWorkbench))
}

export { TeamWorkbench } from './TeamWorkbench.tsx'
export type { TeamWorkbenchProps } from './TeamWorkbench.tsx'
