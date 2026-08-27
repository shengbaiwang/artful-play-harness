// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  requestGamePreviewBuild, requestGamePreviewCapture, requestGamePreviewEvidence,
} from '../src/client/preview-api.ts'

afterEach(() => { vi.restoreAllMocks() })

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const CAPTURE_LIMITS = {
  maxScreenshotBytes: 8_388_608,
  maxRecordingBytes: 67_108_864,
  maxRecordingDurationMs: 300_000,
}

const PROJECT = {
  name: 'game-alpha',
  path: '/games/game-alpha',
  bundledExample: false,
}

describe('requestGamePreviewBuild', () => {
  it('accepts valid success and failure responses', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({
        ok: true,
        project: PROJECT,
        previewUrl: '/game-preview/assets/1/index.html',
        captureLimits: CAPTURE_LIMITS,
      }))
      .mockResolvedValueOnce(response({
        ok: false,
        project: PROJECT,
        code: 'EXPORT_FAILED',
        message: 'failed',
        diagnostics: 'stderr',
      }, 422))
    await expect(requestGamePreviewBuild()).resolves.toEqual({
      ok: true,
      project: PROJECT,
      previewUrl: '/game-preview/assets/1/index.html',
      captureLimits: CAPTURE_LIMITS,
    })
    await expect(requestGamePreviewBuild()).resolves.toEqual({
      ok: false,
      project: PROJECT,
      code: 'EXPORT_FAILED',
      message: 'failed',
      diagnostics: 'stderr',
    })
    expect(fetch).toHaveBeenCalledWith('/game-preview/build', {
      method: 'POST',
      headers: { accept: 'application/json' },
    })
  })

  it('returns network, JSON, and schema failures as data', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce('offline text')
      .mockResolvedValueOnce(new Response('not json', { status: 500 }))
      .mockResolvedValueOnce({ json: vi.fn(async () => { throw 'bad json' }), status: 500 } as unknown as Response)
      .mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response('invalid'))
      .mockResolvedValueOnce(response({ ok: true, project: PROJECT, previewUrl: 'https://evil.example/game' }))
      .mockResolvedValueOnce(response({
        ok: true,
        project: PROJECT,
        previewUrl: '/game-preview/assets/1/index.html',
        captureLimits: { ...CAPTURE_LIMITS, maxScreenshotBytes: 0 },
      }))
      .mockResolvedValueOnce(response({ ok: false, project: PROJECT, code: 'EXPORT_FAILED', message: 3, diagnostics: '' }))
      .mockResolvedValueOnce(response({ ok: false, project: PROJECT, code: 'UNKNOWN', message: 'x', diagnostics: '' }, 500))
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline text' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewBuild()).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
  })
})

describe('requestGamePreviewCapture', () => {
  it('posts screenshot and video bytes with bounded metadata headers', async () => {
    const screenshot = new Blob(['png'], { type: 'image/png' })
    const video = new Blob(['webm'], { type: 'video/webm;codecs=vp9' })
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({
        ok: true,
        kind: 'screenshot',
        mediaFile: 'evidence/captures/shot.png',
        metadataFile: 'evidence/captures/shot.json',
        byteLength: 3,
      }, 201))
      .mockResolvedValueOnce(response({ ok: false, code: 'BUILD_UNKNOWN', message: 'retired' }, 409))
    await expect(requestGamePreviewCapture({
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      blob: screenshot,
      width: 640,
      height: 360,
    })).resolves.toEqual({
      ok: true,
      kind: 'screenshot',
      mediaFile: 'evidence/captures/shot.png',
      metadataFile: 'evidence/captures/shot.json',
      byteLength: 3,
    })
    await expect(requestGamePreviewCapture({
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'video',
      blob: video,
      width: 1280,
      height: 720,
      durationMs: 1_500,
    })).resolves.toEqual({ ok: false, code: 'BUILD_UNKNOWN', message: 'retired' })
    expect(fetch).toHaveBeenNthCalledWith(1, '/game-preview/capture', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'image/png',
        'x-dsh-game-preview-url': '/game-preview/assets/1/index.html',
        'x-dsh-game-capture-kind': 'screenshot',
        'x-dsh-game-capture-width': '640',
        'x-dsh-game-capture-height': '360',
      },
      body: screenshot,
    })
    const secondRequest = fetch.mock.calls[1]
    expect(secondRequest?.[0]).toBe('/game-preview/capture')
    expect(secondRequest?.[1]?.body).toBe(video)
    const secondHeaders = new Headers(secondRequest?.[1]?.headers)
    expect(secondHeaders.get('content-type')).toBe('video/webm')
    expect(secondHeaders.get('x-dsh-game-capture-duration-ms')).toBe('1500')
  })

  it('returns network, JSON, and capture-schema failures as data', async () => {
    const blob = new Blob(['x'], { type: '' })
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce('offline text')
      .mockResolvedValueOnce(new Response('not json', { status: 500 }))
      .mockResolvedValueOnce({ json: vi.fn(async () => { throw 'bad json' }), status: 500 } as unknown as Response)
      .mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response({
        ok: true, kind: 'screenshot', mediaFile: '../shot.png', metadataFile: 'shot.json', byteLength: 1,
      }))
      .mockResolvedValueOnce(response({
        ok: true, kind: 'video', mediaFile: 'shot.png', metadataFile: 'shot.json', byteLength: 1,
      }))
      .mockResolvedValueOnce(response({
        ok: true, kind: 'video', mediaFile: 'shot.webm', metadataFile: '/shot.json', byteLength: 1,
      }))
      .mockResolvedValueOnce(response({
        ok: true, kind: 'video', mediaFile: 'shot.webm', metadataFile: 'shot.json', byteLength: 0,
      }))
      .mockResolvedValueOnce(response({ ok: false, code: 'UNKNOWN', message: 'x' }))
      .mockResolvedValueOnce(response({ ok: false, code: 'SAVE_FAILED', message: 3 }))
    const draft = {
      previewUrl: '/game-preview/assets/1/index.html', kind: 'screenshot' as const, blob, width: 1, height: 1,
    }
    await expect(requestGamePreviewCapture(draft)).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline' })
    await expect(requestGamePreviewCapture(draft)).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline text' })
    for (let index = 0; index < 9; index += 1) {
      await expect(requestGamePreviewCapture(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    }
  })
})

describe('requestGamePreviewEvidence', () => {
  const draft = {
    version: 1 as const,
    previewUrl: '/game-preview/assets/1/index.html',
    startedAt: 1,
    endedAt: 2,
    outcome: 'mixed' as const,
    telemetry: { sequence: -1, logs: [] },
  }

  it('posts one JSON draft and accepts saved and business-failure responses', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({ ok: true, evidenceFile: 'evidence/playtests/run.json' }, 201))
      .mockResolvedValueOnce(response({ ok: false, code: 'BUILD_UNKNOWN', message: 'retired' }, 409))
    await expect(requestGamePreviewEvidence(draft)).resolves.toEqual({
      ok: true,
      evidenceFile: 'evidence/playtests/run.json',
    })
    await expect(requestGamePreviewEvidence(draft)).resolves.toEqual({
      ok: false,
      code: 'BUILD_UNKNOWN',
      message: 'retired',
    })
    expect(fetch).toHaveBeenCalledWith('/game-preview/evidence', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(draft),
    })
  })

  it('returns network, JSON, and schema failures as data', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce('offline text')
      .mockResolvedValueOnce(new Response('not json', { status: 500 }))
      .mockResolvedValueOnce({ json: vi.fn(async () => { throw 'bad json' }), status: 500 } as unknown as Response)
      .mockResolvedValueOnce(response(null))
      .mockResolvedValueOnce(response({ ok: true, evidenceFile: '../escape.json' }))
      .mockResolvedValueOnce(response({ ok: false, code: 'UNKNOWN', message: 'x' }))
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'NETWORK_ERROR', message: 'offline text' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
    await expect(requestGamePreviewEvidence(draft)).resolves.toMatchObject({ code: 'PROTOCOL_ERROR' })
  })
})
