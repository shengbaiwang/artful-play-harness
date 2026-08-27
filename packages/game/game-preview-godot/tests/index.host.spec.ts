import type { IncomingMessage, ServerResponse } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it, vi } from 'vitest'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import {
  apply, Config, inject, name, type Config as GamePreviewPluginConfig,
} from '../src/index.ts'
import * as GameDesignInvariant from '../src/invariant.ts'

const FULL_CONFIG: Required<GamePreviewPluginConfig> = {
  command: 'godot',
  preset: 'Web',
  exportMode: 'debug',
  timeoutMs: 1_000,
  graceMs: 100,
  maxOutputBytes: 1_024,
  maxBuilds: 2,
  bundledExample: false,
  evidenceDirectory: 'evidence/playtests',
  maxEvidenceBytes: 131_072,
  captureDirectory: 'evidence/captures',
  maxScreenshotBytes: 8_388_608,
  maxRecordingBytes: 67_108_864,
  maxRecordingDurationMs: 300_000,
}

function response() {
  const res = {
    writeHead: vi.fn(),
    end: vi.fn(),
  }
  res.writeHead.mockReturnValue(res)
  return res as unknown as ServerResponse
}

describe('game-preview-godot host plugin', () => {
  it('registers both routes through the real Cordis effect lifecycle', async () => {
    const ctx = new Context()
    const routes: WebRoute[] = []
    const disposers = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]
    ctx.provide('webServer', {
      register: vi.fn((route: WebRoute) => {
        routes.push(route)
        return disposers[routes.length - 1]
      }),
    } as never)
    ctx.provide('subprocess', {} as never)

    const fiber = ctx.plugin({ name, inject, Config, apply }, FULL_CONFIG)
    await fiber.await()
    expect(routes.map(route => [route.kind, route.path])).toEqual([
      ['exact', '/game-preview/build'],
      ['prefix', '/game-preview/assets'],
      ['exact', '/game-preview/evidence'],
      ['exact', '/game-preview/capture'],
    ])
    await routes[0]!.handler({ method: 'GET' } as IncomingMessage, response())
    await routes[1]!.handler({ method: 'GET', url: '/game-preview/assets' } as IncomingMessage, response())
    await routes[2]!.handler({ method: 'GET' } as IncomingMessage, response())
    await routes[3]!.handler({ method: 'GET' } as IncomingMessage, response())
    await fiber.dispose()
    expect(disposers[0]).toHaveBeenCalledTimes(1)
    expect(disposers[1]).toHaveBeenCalledTimes(1)
    expect(disposers[2]).toHaveBeenCalledTimes(1)
    expect(disposers[3]).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid resolved configuration before route registration', () => {
    const ctx = {
      subprocess: {},
      logger: { warn: vi.fn() },
      effect: vi.fn(),
      webServer: { register: vi.fn() },
    } as unknown as Context
    const invalid: Array<[Partial<Required<GamePreviewPluginConfig>>, string]> = [
      [{ command: ' ' }, 'command must be non-empty'],
      [{ preset: ' ' }, 'preset must be non-empty'],
      [{ timeoutMs: 0 }, 'timeoutMs must be a positive integer'],
      [{ timeoutMs: 1.5 }, 'timeoutMs must be a positive integer'],
      [{ graceMs: 0 }, 'graceMs must be a positive integer'],
      [{ maxOutputBytes: 0 }, 'maxOutputBytes must be a positive integer'],
      [{ maxBuilds: 0 }, 'maxBuilds must be a positive integer'],
      [{ maxBuilds: 1 }, 'maxBuilds must be at least 2'],
      [{ evidenceDirectory: '' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ evidenceDirectory: '../outside' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ evidenceDirectory: '/outside' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ evidenceDirectory: 'C:\\outside' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ evidenceDirectory: '.' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ evidenceDirectory: 'evidence//runs' }, 'evidenceDirectory must be a non-empty project-relative directory'],
      [{ maxEvidenceBytes: 0 }, 'maxEvidenceBytes must be a positive integer'],
      [{ captureDirectory: '' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ captureDirectory: '../outside' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ captureDirectory: '/outside' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ captureDirectory: 'C:\\outside' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ captureDirectory: '.' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ captureDirectory: 'evidence//captures' }, 'captureDirectory must be a non-empty project-relative directory'],
      [{ maxScreenshotBytes: 0 }, 'maxScreenshotBytes must be a positive integer'],
      [{ maxRecordingBytes: 0 }, 'maxRecordingBytes must be a positive integer'],
      [{ maxRecordingDurationMs: 0 }, 'maxRecordingDurationMs must be a positive integer'],
    ]
    for (const [override, message] of invalid) {
      expect(() => { apply(ctx, { ...FULL_CONFIG, ...override }) }).toThrow(message)
    }
    expect(ctx.effect).not.toHaveBeenCalled()
  })

  it('reserves package ownership through its invariant companion', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = ctx.plugin(GameDesignInvariant)
    await fiber.await()
    expect(GameDesignInvariant.name).toBe('game-preview-godot-invariant')
    expect(GameDesignInvariant.inject).toEqual(['invariants'])
    await fiber.dispose()
  })
})
