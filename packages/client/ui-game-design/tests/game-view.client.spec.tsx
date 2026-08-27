// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  createSnapshotStore, type SessionListState, type WorkspaceListState,
} from '@deepseek-ai/dsh-client-runtime/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import type { GameViewProps } from '../src/client/GameView.tsx'
import { GameView } from '../src/client/GameView.tsx'
import type { GamePreviewClientResult } from '../src/client/preview-api.ts'
import { GAME_PREVIEW_TELEMETRY_PROTOCOL, MAX_GAME_PREVIEW_LOGS } from '../src/client/preview-telemetry.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const COPY: Record<string, string> = {
  'preview.title': 'Godot Web preview',
  'preview.project': 'Current project',
  'preview.example': 'Bundled example',
  'preview.status.building': 'Exporting the current project',
  'preview.status.loading': 'Loading the Web build',
  'preview.status.ready': 'Godot Web build loaded',
  'preview.status.error': 'Build failed',
  'preview.empty.building': 'Generating files',
  'preview.empty.error': 'Fix the error',
  'preview.rebuilding': 'Rebuilding',
  'preview.keyboard': 'Click the game',
  'control.rebuild': 'Rebuild current project',
  'capture.title': 'Visual evidence',
  'capture.description': 'Choose a tab, window, or screen.',
  'capture.screenshot': 'Take screenshot',
  'capture.record': 'Start recording',
  'capture.stop': 'Stop recording',
  'capture.authorizing': 'Choose a surface',
  'capture.recording': 'Recording',
  'capture.finishing': 'Finishing',
  'capture.saving': 'Saving capture',
  'capture.saved.screenshot': 'Screenshot saved',
  'capture.saved.video': 'Recording saved',
  'capture.error': 'Capture failed',
  'telemetry.title': 'Playtest telemetry',
  'telemetry.connected': 'Connected to current build',
  'telemetry.waiting': 'Waiting for game instrumentation',
  'telemetry.state': 'State snapshot',
  'telemetry.performance': 'Performance',
  'telemetry.logs': 'Game log',
  'telemetry.empty': 'No data',
  'telemetry.tick': 'Tick',
  'telemetry.hash': 'State hash',
  'feedback.title': 'Save playtest evidence',
  'feedback.description': 'Save this build',
  'feedback.outcome': 'Outcome',
  'feedback.pass': 'Pass',
  'feedback.mixed': 'Mixed',
  'feedback.fail': 'Fail',
  'feedback.note': 'Player feedback',
  'feedback.note.placeholder': 'Optional notes',
  'feedback.save': 'Save this playtest',
  'feedback.saving': 'Saving',
  'feedback.saved': 'Evidence saved',
  'feedback.error': 'Save failed',
  'error.EXPORT_FAILED': 'Export failed',
}

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {},
    jobsBySession: {}, currentAddress: undefined,
  }))
}

function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceListState>({
    items: [], archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
    baselinesReady: true, recentWorkspaceId: undefined,
  }))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const CAPTURE_LIMITS = {
  maxScreenshotBytes: 8_388_608,
  maxRecordingBytes: 67_108_864,
  maxRecordingDurationMs: 300_000,
}

function preview(generation: number): Extract<GamePreviewClientResult, { ok: true }> {
  return {
    ok: true,
    project: {
      name: 'prototype',
      path: '/games/prototype',
      bundledExample: true,
    },
    previewUrl: `/game-preview/assets/${String(generation)}/index.html`,
    captureLimits: CAPTURE_LIMITS,
  }
}

function mount(
  buildPreview: GameViewProps['buildPreview'],
  saveEvidence: GameViewProps['saveEvidence'] = vi.fn(async () => ({
    ok: true as const,
    evidenceFile: 'evidence/playtests/default.json',
  })),
  overrides: Partial<Pick<
    GameViewProps, 'saveCapture' | 'captureScreenshot' | 'startRecording'
  >> = {},
) {
  const props = {
    sessionId: 'session-a',
    useSession: vi.fn(),
    useSessions: emptySessions(),
    useWorkspaces: emptyWorkspaces(),
    inspect: null,
    onInspectDone: vi.fn(),
    buildPreview,
    saveEvidence,
    saveCapture: vi.fn(async () => ({
      ok: true as const,
      kind: 'screenshot' as const,
      mediaFile: 'evidence/captures/default.png',
      metadataFile: 'evidence/captures/default.json',
      byteLength: 3,
    })),
    captureScreenshot: vi.fn(async () => ({
      blob: new Blob(['png'], { type: 'image/png' }), width: 640, height: 360,
    })),
    startRecording: vi.fn(),
    ...overrides,
    t: (key: string) => COPY[key] ?? key,
  } as unknown as GameViewProps
  return render(<GameView {...props} />)
}

describe('GameView', () => {
  it('automatically builds and loads the returned immutable Godot URL', async () => {
    const first = deferred<GamePreviewClientResult>()
    const buildPreview = vi.fn(() => first.promise)
    mount(buildPreview)
    expect(buildPreview).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Exporting the current project')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rebuild current project' }).getAttribute('disabled')).not.toBeNull()

    await act(async () => { first.resolve(preview(1)) })
    const frame = screen.getByTitle('Godot Web preview')
    expect(frame.getAttribute('src')).toBe('/game-preview/assets/1/index.html')
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock')
    expect(screen.getByText('Current project: prototype').getAttribute('title')).toBe('/games/prototype')
    expect(screen.getByText('Bundled example')).toBeTruthy()
    expect(screen.getByText('Loading the Web build')).toBeTruthy()
    fireEvent.load(frame)
    expect(screen.getByText('Godot Web build loaded')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rebuild current project' }).getAttribute('disabled')).toBeNull()
  })

  it('keeps the prior game mounted while rebuilding and after a failed export', async () => {
    const first = deferred<GamePreviewClientResult>()
    const second = deferred<GamePreviewClientResult>()
    const third = deferred<GamePreviewClientResult>()
    const buildPreview = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    mount(buildPreview)
    await act(async () => { first.resolve(preview(1)) })
    fireEvent.load(screen.getByTitle('Godot Web preview'))

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild current project' }))
    expect(screen.getByText('Rebuilding')).toBeTruthy()
    expect(screen.getByTitle('Godot Web preview').getAttribute('src')).toContain('/1/')
    fireEvent.load(screen.getByTitle('Godot Web preview'))
    expect(screen.getByText('Rebuilding')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rebuild current project' }).getAttribute('disabled')).not.toBeNull()
    await act(async () => {
      second.resolve({
        ok: false,
        code: 'EXPORT_FAILED',
        message: 'exit 1',
        diagnostics: 'missing templates',
      })
    })
    expect(screen.getByRole('alert').textContent).toContain('Export failed')
    expect(screen.getByRole('alert').textContent).toContain('missing templates')
    expect(screen.getByTitle('Godot Web preview').getAttribute('src')).toContain('/1/')

    fireEvent.click(screen.getByRole('button', { name: 'Rebuild current project' }))
    await act(async () => { third.resolve(preview(2)) })
    expect(screen.getByTitle('Godot Web preview').getAttribute('src')).toContain('/2/')
  })

  it('shows an initial build failure without mounting an iframe and ignores completion after unmount', async () => {
    const first = deferred<GamePreviewClientResult>()
    const view = mount(() => first.promise)
    await act(async () => {
      first.resolve({ ok: false, code: 'EXPORT_FAILED', message: 'exit 1', diagnostics: '' })
    })
    expect(screen.queryByTitle('Godot Web preview')).toBeNull()
    expect(screen.getByText('Fix the error')).toBeTruthy()
    view.unmount()

    const stale = deferred<GamePreviewClientResult>()
    const secondView = mount(() => stale.promise)
    secondView.unmount()
    await act(async () => { stale.resolve(preview(3)) })
    expect(screen.queryByTitle('Godot Web preview')).toBeNull()
  })

  it('accepts only ordered bounded telemetry from the mounted opaque iframe', async () => {
    mount(async () => preview(1))
    const frame = await screen.findByTitle('Godot Web preview') as HTMLIFrameElement
    const post = (data: unknown, source: MessageEventSource | null = frame.contentWindow): void => {
      const event = new MessageEvent('message', { data })
      Object.defineProperty(event, 'source', { value: source })
      window.dispatchEvent(event)
    }
    const base = { protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL, version: 1 }

    act(() => {
      post({ ...base, sequence: 1, kind: 'state', tick: 7, stateHash: 'tick:7', snapshot: { tick: 7 } }, window)
    })
    expect(screen.getByText('Waiting for game instrumentation')).toBeTruthy()
    act(() => {
      post({ ...base, sequence: 1, kind: 'state', tick: 7, stateHash: 'tick:7', snapshot: { tick: 7 } })
      post({ ...base, sequence: 2, kind: 'performance', fps: 59.9, frameTimeMs: 16.7 })
      for (let index = 0; index < MAX_GAME_PREVIEW_LOGS + 3; index += 1) {
        post({ ...base, sequence: index + 3, kind: 'log', level: 'info', message: `log-${index}` })
      }
      post({ ...base, sequence: 1, kind: 'state', snapshot: { tick: 1 } })
    })

    expect(screen.getByText('Connected to current build')).toBeTruthy()
    expect(screen.getByText('Tick: 7')).toBeTruthy()
    expect(screen.getByText('State hash: tick:7')).toBeTruthy()
    expect(screen.getByText('59.9 FPS · 16.70 ms')).toBeTruthy()
    expect(screen.queryByText('[info] log-0')).toBeNull()
    expect(screen.getByText(`[info] log-${MAX_GAME_PREVIEW_LOGS + 2}`)).toBeTruthy()
  })

  it('persists explicit player feedback with the current accepted telemetry', async () => {
    const saved = deferred<Awaited<ReturnType<GameViewProps['saveEvidence']>>>()
    const saveEvidence = vi.fn(() => saved.promise)
    mount(async () => preview(1), saveEvidence)
    const frame = await screen.findByTitle('Godot Web preview') as HTMLIFrameElement
    const save = screen.getByRole('button', { name: 'Save this playtest' })
    expect(save.getAttribute('disabled')).not.toBeNull()
    fireEvent.load(frame)
    expect(save.getAttribute('disabled')).toBeNull()

    const event = new MessageEvent('message', {
      data: {
        protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
        version: 1,
        sequence: 1,
        kind: 'state',
        tick: 4,
        stateHash: 'tick:4',
        snapshot: { score: 9 },
      },
    })
    Object.defineProperty(event, 'source', { value: frame.contentWindow })
    act(() => {
      window.dispatchEvent(event)
      const performance = new MessageEvent('message', {
        data: {
          protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL,
          version: 1,
          sequence: 2,
          kind: 'performance',
          fps: 58,
          frameTimeMs: 17.2,
        },
      })
      Object.defineProperty(performance, 'source', { value: frame.contentWindow })
      window.dispatchEvent(performance)
    })
    fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'fail' } })
    fireEvent.change(screen.getByLabelText('Player feedback'), { target: { value: '  jump input dropped  ' } })
    fireEvent.click(save)
    expect(screen.getByRole('button', { name: 'Saving' }).getAttribute('disabled')).not.toBeNull()
    expect(saveEvidence).toHaveBeenCalledWith(expect.objectContaining({
      version: 1,
      previewUrl: '/game-preview/assets/1/index.html',
      outcome: 'fail',
      note: 'jump input dropped',
      telemetry: {
        sequence: 2,
        state: { sequence: 1, tick: 4, stateHash: 'tick:4', snapshot: { score: 9 } },
        performance: { sequence: 2, fps: 58, frameTimeMs: 17.2 },
        logs: [],
      },
    }))
    await act(async () => { saved.resolve({ ok: true, evidenceFile: 'evidence/playtests/run.json' }) })
    expect(screen.getByRole('status').textContent).toContain('evidence/playtests/run.json')
  })

  it('saves a judgment without instrumentation or a note and renders save failures', async () => {
    const saveEvidence = vi.fn(async (_draft: Parameters<GameViewProps['saveEvidence']>[0]) => ({
      ok: false as const,
      code: 'SAVE_FAILED' as const,
      message: 'disk unavailable',
    }))
    mount(async () => preview(1), saveEvidence)
    const frame = await screen.findByTitle('Godot Web preview')
    fireEvent.load(frame)
    fireEvent.click(screen.getByRole('button', { name: 'Save this playtest' }))
    await screen.findByRole('alert')
    expect(saveEvidence).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'mixed',
      telemetry: { sequence: -1, logs: [] },
    }))
    expect(saveEvidence.mock.calls[0]?.[0]).not.toHaveProperty('note')
    expect(screen.getByRole('alert').textContent).toContain('disk unavailable')
  })

  it('copies optional performance and log fields but ignores a save completed after rebuild', async () => {
    const firstBuild = deferred<GamePreviewClientResult>()
    const secondBuild = deferred<GamePreviewClientResult>()
    const buildPreview = vi.fn()
      .mockReturnValueOnce(firstBuild.promise)
      .mockReturnValueOnce(secondBuild.promise)
    const saved = deferred<Awaited<ReturnType<GameViewProps['saveEvidence']>>>()
    const saveEvidence = vi.fn(() => saved.promise)
    mount(buildPreview, saveEvidence)
    await act(async () => { firstBuild.resolve(preview(1)) })
    const frame = screen.getByTitle('Godot Web preview') as HTMLIFrameElement
    fireEvent.load(frame)
    const post = (data: unknown): void => {
      const event = new MessageEvent('message', { data })
      Object.defineProperty(event, 'source', { value: frame.contentWindow })
      window.dispatchEvent(event)
    }
    act(() => {
      post({ invalid: true })
      post({
        protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL, version: 1, sequence: 1,
        kind: 'state', snapshot: { score: 1 },
      })
      post({
        protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL, version: 1, sequence: 2,
        kind: 'performance', fps: 55, frameTimeMs: 18.2, memoryBytes: 8_192,
      })
      post({
        protocol: GAME_PREVIEW_TELEMETRY_PROTOCOL, version: 1, sequence: 3,
        kind: 'log', level: 'error', message: 'fixture error',
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save this playtest' }))
    expect(saveEvidence).toHaveBeenCalledWith(expect.objectContaining({
      telemetry: {
        sequence: 3,
        state: { sequence: 1, snapshot: { score: 1 } },
        performance: { sequence: 2, fps: 55, frameTimeMs: 18.2, memoryBytes: 8_192 },
        logs: [{ sequence: 3, level: 'error', message: 'fixture error' }],
      },
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild current project' }))
    await act(async () => { saved.resolve({ ok: true, evidenceFile: 'evidence/playtests/stale.json' }) })
    expect(screen.queryByRole('status')).toBeNull()
    await act(async () => { secondBuild.resolve(preview(2)) })
  })

  it('captures, uploads, and reports one screenshot and one recording', async () => {
    const screenshot = { blob: new Blob(['png'], { type: 'image/png' }), width: 640, height: 360 }
    const captureScreenshot = vi.fn(async () => screenshot)
    const recordingResult = deferred<{
      blob: Blob
      width: number
      height: number
      durationMs: number
    }>()
    const active = {
      finished: recordingResult.promise,
      stop: vi.fn(),
      cancel: vi.fn(),
    }
    const startRecording = vi.fn(async () => active)
    const screenshotSaved = deferred<Awaited<ReturnType<GameViewProps['saveCapture']>>>()
    const saveCapture = vi.fn((draft: Parameters<GameViewProps['saveCapture']>[0]) => draft.kind === 'screenshot'
      ? screenshotSaved.promise
      : Promise.resolve({
        ok: true as const,
        kind: draft.kind,
        mediaFile: 'evidence/captures/capture.webm',
        metadataFile: 'evidence/captures/capture.json',
        byteLength: draft.blob.size,
      }))
    mount(async () => preview(1), undefined, { captureScreenshot, startRecording, saveCapture })
    const frame = await screen.findByTitle('Godot Web preview')
    fireEvent.load(frame)

    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    expect(captureScreenshot).toHaveBeenCalledWith(expect.any(HTMLElement), CAPTURE_LIMITS.maxScreenshotBytes)
    expect((await screen.findByRole('status')).textContent).toContain('Saving capture')
    await act(async () => {
      screenshotSaved.resolve({
        ok: true,
        kind: 'screenshot',
        mediaFile: 'evidence/captures/capture.png',
        metadataFile: 'evidence/captures/capture.json',
        byteLength: screenshot.blob.size,
      })
    })
    expect((await screen.findByRole('status')).textContent).toContain('evidence/captures/capture.png')
    expect(saveCapture).toHaveBeenLastCalledWith({
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'screenshot',
      blob: screenshot.blob,
      width: 640,
      height: 360,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    const stop = await screen.findByRole('button', { name: 'Stop recording' })
    expect(startRecording).toHaveBeenCalledWith(expect.any(HTMLElement), CAPTURE_LIMITS)
    expect(screen.getByText('Recording')).toBeTruthy()
    fireEvent.click(stop)
    expect(active.stop).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Finishing' }).getAttribute('disabled')).not.toBeNull()
    const video = {
      blob: new Blob(['webm'], { type: 'video/webm' }), width: 1280, height: 720, durationMs: 1_500,
    }
    await act(async () => { recordingResult.resolve(video) })
    expect((await screen.findByRole('status')).textContent).toContain('evidence/captures/capture.webm')
    expect(saveCapture).toHaveBeenLastCalledWith({
      previewUrl: '/game-preview/assets/1/index.html',
      kind: 'video',
      blob: video.blob,
      width: 1_280,
      height: 720,
      durationMs: 1_500,
    })
  })

  it('contains capture authorization, recording, and persistence failures', async () => {
    const captureScreenshot = vi.fn()
      .mockRejectedValueOnce(new Error('permission denied'))
      .mockResolvedValueOnce({ blob: new Blob(['png'], { type: 'image/png' }), width: 1, height: 1 })
      .mockRejectedValueOnce('capture disconnected')
    const finished = deferred<{ blob: Blob; width: number; height: number; durationMs: number }>()
    const active = { finished: finished.promise, stop: vi.fn(), cancel: vi.fn() }
    const finishedWithError = deferred<{ blob: Blob; width: number; height: number; durationMs: number }>()
    const activeWithError = {
      finished: finishedWithError.promise, stop: vi.fn(), cancel: vi.fn(),
    }
    const startRecording = vi.fn()
      .mockRejectedValueOnce(new Error('permission revoked'))
      .mockRejectedValueOnce('surface unavailable')
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(activeWithError)
    const saveCapture = vi.fn(async () => ({
      ok: false as const, code: 'SAVE_FAILED', message: 'disk unavailable',
    }))
    mount(async () => preview(1), undefined, { captureScreenshot, startRecording, saveCapture })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))

    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    expect((await screen.findByRole('alert')).textContent).toContain('permission denied')
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    expect((await screen.findByRole('alert')).textContent).toContain('permission revoked')
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    expect((await screen.findByRole('alert')).textContent).toContain('surface unavailable')
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    await screen.findByRole('button', { name: 'Stop recording' })
    await act(async () => { finished.resolve(Promise.reject(new Error('recorder disconnected')) as never) })
    expect((await screen.findByRole('alert')).textContent).toContain('recorder disconnected')
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    await screen.findByRole('button', { name: 'Stop recording' })
    await act(async () => { finishedWithError.resolve(Promise.reject(new Error('encoder stopped')) as never) })
    expect((await screen.findByRole('alert')).textContent).toContain('encoder stopped')

    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    expect((await screen.findByRole('alert')).textContent).toContain('disk unavailable')
    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    expect((await screen.findByRole('alert')).textContent).toContain('capture disconnected')
  })

  it('cancels an authorized recording completed after its view is discarded', async () => {
    const authorized = deferred<Awaited<ReturnType<GameViewProps['startRecording']>>>()
    const startRecording = vi.fn(() => authorized.promise)
    const view = mount(async () => preview(1), undefined, { startRecording })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    const active = {
      finished: new Promise<never>(() => undefined),
      stop: vi.fn(),
      cancel: vi.fn(),
    }
    view.unmount()
    await act(async () => { authorized.resolve(active) })
    expect(active.cancel).toHaveBeenCalledTimes(1)
  })

  it('ignores every screenshot and recording continuation after view disposal', async () => {
    let pendingScreenshot = deferred<{ blob: Blob; width: number; height: number }>()
    let saveCapture = vi.fn<GameViewProps['saveCapture']>()
    let view = mount(async () => preview(1), undefined, {
      captureScreenshot: vi.fn(() => pendingScreenshot.promise), saveCapture,
    })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))
    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    view.unmount()
    await act(async () => {
      pendingScreenshot.resolve({ blob: new Blob(['png']), width: 1, height: 1 })
    })
    expect(saveCapture).not.toHaveBeenCalled()

    pendingScreenshot = deferred()
    view = mount(async () => preview(1), undefined, {
      captureScreenshot: vi.fn(() => pendingScreenshot.promise), saveCapture,
    })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))
    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    view.unmount()
    await act(async () => { pendingScreenshot.resolve(Promise.reject(new Error('late screenshot')) as never) })

    const pendingSave = deferred<Awaited<ReturnType<GameViewProps['saveCapture']>>>()
    saveCapture = vi.fn(() => pendingSave.promise)
    view = mount(async () => preview(1), undefined, { saveCapture })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))
    fireEvent.click(screen.getByRole('button', { name: 'Take screenshot' }))
    await vi.waitFor(() => { expect(saveCapture).toHaveBeenCalledTimes(1) })
    view.unmount()
    await act(async () => {
      pendingSave.resolve({
        ok: true, kind: 'screenshot', mediaFile: 'late.png', metadataFile: 'late.json', byteLength: 1,
      })
    })

    const pendingStart = deferred<Awaited<ReturnType<GameViewProps['startRecording']>>>()
    view = mount(async () => preview(1), undefined, { startRecording: vi.fn(() => pendingStart.promise) })
    fireEvent.load(await screen.findByTitle('Godot Web preview'))
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    view.unmount()
    await act(async () => { pendingStart.resolve(Promise.reject(new Error('late authorization')) as never) })

    for (const settles of ['resolve', 'reject'] as const) {
      const completion = deferred<{ blob: Blob; width: number; height: number; durationMs: number }>()
      const active = { finished: completion.promise, stop: vi.fn(), cancel: vi.fn() }
      saveCapture = vi.fn<GameViewProps['saveCapture']>()
      view = mount(async () => preview(1), undefined, {
        startRecording: vi.fn(async () => active), saveCapture,
      })
      fireEvent.load(await screen.findByTitle('Godot Web preview'))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      view.unmount()
      await act(async () => {
        completion.resolve(settles === 'resolve'
          ? { blob: new Blob(['webm']), width: 1, height: 1, durationMs: 1 }
          : Promise.reject(new Error('late recording')) as never)
      })
      expect(saveCapture).not.toHaveBeenCalled()
    }
  })
})
