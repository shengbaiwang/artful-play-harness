import { describe, expect, it, vi } from 'vitest'
import type { SettingsDescribeFace } from '@deepseek-ai/dsh-client-ui-settings/client'
import { inspectGameTeamProviders, inspectGodotConnection } from '../src/client/index.ts'

function ok<T>(value: T) {
  return { rpcId: 'readiness' as never, result: { ok: true as const, value } }
}

describe('game-team readiness adapters', () => {
  it('joins generic provider activation, settings paths, and credential references', async () => {
    const api = {
      llm: {
        providers: vi.fn(() => Promise.resolve(ok({ providers: [
          { provider: 'glm', displayName: 'GLM', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'glm'], active: true },
          { provider: 'qwen', displayName: 'Qwen', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'qwen'], active: true },
          { provider: 'openrouter', displayName: 'OpenRouter', settingsNs: 'missing', settingsPath: ['providers', 'openrouter'], active: false },
          { provider: 'native', displayName: 'Native', settingsNs: '', settingsPath: [], active: true },
        ] }))),
      },
      credentials: {
        describe: vi.fn(({ refs }: { refs: string[] }) => Promise.resolve(ok({
          credentials: Object.fromEntries(refs.map(ref => [ref, {
            configured: ref === 'GLM_API_KEY', writable: true,
          }])),
        }))),
      },
    }
    const describe = {
      ensure: vi.fn(() => Promise.resolve()),
      getSnapshot: vi.fn(() => ({
        status: 'ready' as const,
        error: null,
        view: {
          writable: true,
          hasDocument: true,
          namespaces: [{
            ns: 'llm-pi-ai',
            value: { providers: {
              glm: { apiKeyEnv: 'GLM_API_KEY' },
              qwen: { apiKeyEnv: 'QWEN_API_KEY' },
            } },
          }],
        },
      })),
    } as unknown as SettingsDescribeFace
    const schema = {
      getPath(value: unknown, path: readonly string[]): unknown {
        let current = value
        for (const key of path) current = (current as Record<string, unknown>)[key]
        return current
      },
    }

    await expect(inspectGameTeamProviders(api as never, describe, schema as never)).resolves.toEqual([
      { provider: 'glm', active: true, credential: 'configured' },
      { provider: 'qwen', active: true, credential: 'missing' },
      { provider: 'openrouter', active: false, credential: 'unknown' },
      { provider: 'native', active: true, credential: 'not-required' },
    ])
    expect(api.credentials.describe).toHaveBeenCalledWith({ refs: ['GLM_API_KEY', 'QWEN_API_KEY'] })
  })

  it('reports real Godot probe success, adapter rejection, and transport failure', async () => {
    const success = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })))
    const rejected = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: false, message: 'export template missing' }), { status: 503 })))
    const failed = vi.fn(() => Promise.reject(new Error('connection refused')))

    await expect(inspectGodotConnection(success as typeof fetch)).resolves.toEqual({
      ok: true, message: 'Godot Web export completed.',
    })
    await expect(inspectGodotConnection(rejected as typeof fetch)).resolves.toEqual({
      ok: false, message: 'export template missing',
    })
    await expect(inspectGodotConnection(failed as typeof fetch)).resolves.toEqual({
      ok: false, message: 'connection refused',
    })
    expect(success).toHaveBeenCalledWith('/game-preview/build', { method: 'POST' })
  })
})
