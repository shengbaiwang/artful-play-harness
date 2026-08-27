/** Presentation for automatic Godot Web builds and the isolated game iframe. */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  GamePreviewCaptureClientResult, GamePreviewCaptureDraft, GamePreviewClientResult,
  GamePreviewEvidenceClientResult, GamePreviewEvidenceDraft,
} from './preview-api.ts'
import type {
  GameScreenCaptureLimits, GameScreenRecording, GameScreenRecordingResult, GameScreenScreenshot,
} from './screen-capture.ts'
import {
  MAX_GAME_PREVIEW_LOGS, parseGamePreviewTelemetry, type GamePreviewTelemetry,
} from './preview-telemetry.ts'
import type { GamePreviewProjectInfo } from '../types.ts'
import css from './GameView.module.css'

interface GamePreviewFace {
  buildPreview: () => Promise<GamePreviewClientResult>
  saveEvidence: (draft: GamePreviewEvidenceDraft) => Promise<GamePreviewEvidenceClientResult>
  saveCapture: (draft: GamePreviewCaptureDraft) => Promise<GamePreviewCaptureClientResult>
  captureScreenshot: (element: HTMLElement, maximumBytes: number) => Promise<GameScreenScreenshot>
  startRecording: (element: HTMLElement, limits: GameScreenCaptureLimits) => Promise<GameScreenRecording>
}

type Phase = 'building' | 'loading' | 'ready' | 'error'

interface ViewState {
  phase: Phase
  previewUrl?: string
  startedAt?: number
  captureLimits?: GameScreenCaptureLimits
  project?: GamePreviewProjectInfo
  failure?: Extract<GamePreviewClientResult, { ok: false }>
}

interface TelemetryState {
  sequence: number
  state?: Extract<GamePreviewTelemetry, { kind: 'state' }>
  performance?: Extract<GamePreviewTelemetry, { kind: 'performance' }>
  logs: Extract<GamePreviewTelemetry, { kind: 'log' }>[]
}

const EMPTY_TELEMETRY: TelemetryState = { sequence: -1, logs: [] }

type CaptureState =
  | { phase: 'idle' }
  | { phase: 'authorizing'; kind: 'screenshot' | 'video' }
  | { phase: 'recording' | 'finishing' }
  | { phase: 'saving'; kind: 'screenshot' | 'video' }
  | { phase: 'saved'; kind: 'screenshot' | 'video'; mediaFile: string; metadataFile: string }
  | { phase: 'error'; message: string }

/** Complete props derived from the conversation view, locale, and build callback. */
export type GameViewProps = ConvViewProps & PropsLocale<'gameDesign'> & GamePreviewFace

function RestartIcon() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 5V2m0 0h-3M13 2 11.5 3.5A5 5 0 1 0 13 10" /></svg>
}

/** Automatic build status, restart control, diagnostics, and live Godot iframe. */
export function GameView({
  buildPreview, saveEvidence, saveCapture, captureScreenshot, startRecording, t,
}: GameViewProps) {
  const request = useRef(0)
  const evidenceRequest = useRef(0)
  const captureRequest = useRef(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const recording = useRef<GameScreenRecording>()
  const [state, setState] = useState<ViewState>({ phase: 'building' })
  const [telemetry, setTelemetry] = useState<TelemetryState>(EMPTY_TELEMETRY)
  const [outcome, setOutcome] = useState<'pass' | 'fail' | 'mixed'>('mixed')
  const [note, setNote] = useState('')
  const [evidence, setEvidence] = useState<
    { phase: 'idle' | 'saving' } | { phase: 'saved'; evidenceFile: string } | { phase: 'error'; message: string }
  >({ phase: 'idle' })
  const [capture, setCapture] = useState<CaptureState>({ phase: 'idle' })

  const cancelCapture = useCallback((): void => {
    captureRequest.current += 1
    recording.current?.cancel()
    recording.current = undefined
    setCapture({ phase: 'idle' })
  }, [])

  const build = useCallback((): void => {
    const current = ++request.current
    evidenceRequest.current += 1
    cancelCapture()
    setEvidence({ phase: 'idle' })
    setState(({ failure: _failure, ...previous }) => ({ ...previous, phase: 'building' }))
    void buildPreview().then((result) => {
      if (request.current !== current) return
      if (result.ok) {
        setTelemetry(EMPTY_TELEMETRY)
        setOutcome('mixed')
        setNote('')
        setState({
          phase: 'loading', project: result.project, previewUrl: result.previewUrl, startedAt: Date.now(),
          captureLimits: result.captureLimits,
        })
        return
      }
      setState(previous => ({
        ...previous,
        ...(result.project === undefined ? {} : { project: result.project }),
        phase: 'error',
        failure: result,
      }))
    })
  }, [buildPreview, cancelCapture])

  useEffect(() => {
    build()
    return () => {
      request.current += 1
      evidenceRequest.current += 1
      cancelCapture()
    }
  }, [build, cancelCapture])

  useEffect(() => {
    const receive = (event: MessageEvent<unknown>): void => {
      if (event.source !== frame.current?.contentWindow) return
      const message = parseGamePreviewTelemetry(event.data)
      if (message === undefined) return
      setTelemetry((previous) => {
        if (message.sequence <= previous.sequence) return previous
        if (message.kind === 'state') return { ...previous, sequence: message.sequence, state: message }
        if (message.kind === 'performance') return { ...previous, sequence: message.sequence, performance: message }
        return {
          ...previous,
          sequence: message.sequence,
          logs: [...previous.logs, message].slice(-MAX_GAME_PREVIEW_LOGS),
        }
      })
    }
    window.addEventListener('message', receive)
    return () => { window.removeEventListener('message', receive) }
  }, [])

  const persistEvidence = useCallback((): void => {
    /* v8 ignore next -- the only caller is disabled until both preview timestamps exist and while saving. */
    if (state.previewUrl === undefined || state.startedAt === undefined || evidence.phase === 'saving') return
    const current = ++evidenceRequest.current
    const stateSample = telemetry.state === undefined
      ? undefined
      : {
        sequence: telemetry.state.sequence,
        ...(telemetry.state.tick === undefined ? {} : { tick: telemetry.state.tick }),
        ...(telemetry.state.stateHash === undefined ? {} : { stateHash: telemetry.state.stateHash }),
        snapshot: telemetry.state.snapshot,
      }
    const performanceSample = telemetry.performance === undefined
      ? undefined
      : {
        sequence: telemetry.performance.sequence,
        fps: telemetry.performance.fps,
        frameTimeMs: telemetry.performance.frameTimeMs,
        ...(telemetry.performance.memoryBytes === undefined ? {} : { memoryBytes: telemetry.performance.memoryBytes }),
      }
    const trimmedNote = note.trim()
    setEvidence({ phase: 'saving' })
    void saveEvidence({
      version: 1,
      previewUrl: state.previewUrl,
      startedAt: state.startedAt,
      endedAt: Date.now(),
      outcome,
      ...(trimmedNote === '' ? {} : { note: trimmedNote }),
      telemetry: {
        sequence: telemetry.sequence,
        ...(stateSample === undefined ? {} : { state: stateSample }),
        ...(performanceSample === undefined ? {} : { performance: performanceSample }),
        logs: telemetry.logs.map(log => ({
          sequence: log.sequence,
          level: log.level,
          message: log.message,
        })),
      },
    }).then((result) => {
      if (evidenceRequest.current !== current) return
      setEvidence(result.ok
        ? { phase: 'saved', evidenceFile: result.evidenceFile }
        : { phase: 'error', message: result.message })
    })
  }, [evidence.phase, note, outcome, saveEvidence, state.previewUrl, state.startedAt, telemetry])

  const persistCapture = useCallback((
    current: number,
    kind: 'screenshot' | 'video',
    media: GameScreenScreenshot | GameScreenRecordingResult,
    previewUrl: string,
  ): void => {
    setCapture({ phase: 'saving', kind })
    void saveCapture({
      previewUrl,
      kind,
      blob: media.blob,
      width: media.width,
      height: media.height,
      ...kind === 'video' ? { durationMs: (media as GameScreenRecordingResult).durationMs } : {},
    }).then((result) => {
      if (captureRequest.current !== current) return
      setCapture(result.ok
        ? { phase: 'saved', kind: result.kind, mediaFile: result.mediaFile, metadataFile: result.metadataFile }
        : { phase: 'error', message: result.message })
    })
  }, [saveCapture])

  const takeScreenshot = useCallback((): void => {
    /* v8 ignore next -- the only caller is disabled until the stage, URL, and Host limits exist. */
    if (stage.current === null || state.previewUrl === undefined || state.captureLimits === undefined) return
    const current = ++captureRequest.current
    const previewUrl = state.previewUrl
    setCapture({ phase: 'authorizing', kind: 'screenshot' })
    void captureScreenshot(stage.current, state.captureLimits.maxScreenshotBytes).then((media) => {
      if (captureRequest.current !== current) return
      persistCapture(current, 'screenshot', media, previewUrl)
    }).catch((error: unknown) => {
      if (captureRequest.current !== current) return
      setCapture({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
    })
  }, [captureScreenshot, persistCapture, state.captureLimits, state.previewUrl])

  const beginRecording = useCallback((): void => {
    /* v8 ignore next -- the only caller is disabled until the stage, URL, and Host limits exist. */
    if (stage.current === null || state.previewUrl === undefined || state.captureLimits === undefined) return
    const current = ++captureRequest.current
    const previewUrl = state.previewUrl
    setCapture({ phase: 'authorizing', kind: 'video' })
    void startRecording(stage.current, state.captureLimits).then((active) => {
      if (captureRequest.current !== current) {
        active.cancel()
        return
      }
      recording.current = active
      setCapture({ phase: 'recording' })
      void active.finished.then((media) => {
        if (captureRequest.current !== current) return
        recording.current = undefined
        persistCapture(current, 'video', media, previewUrl)
      }).catch((error: unknown) => {
        if (captureRequest.current !== current) return
        recording.current = undefined
        setCapture({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    }).catch((error: unknown) => {
      if (captureRequest.current !== current) return
      setCapture({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
    })
  }, [persistCapture, startRecording, state.captureLimits, state.previewUrl])

  const stopRecording = useCallback((): void => {
    /* v8 ignore next -- the stop control exists only while an active recording is retained. */
    if (recording.current === undefined) return
    setCapture({ phase: 'finishing' })
    recording.current.stop()
  }, [])

  const status = state.phase === 'building'
    ? t('preview.status.building')
    : state.phase === 'loading'
      ? t('preview.status.loading')
      : state.phase === 'ready'
        ? t('preview.status.ready')
        : t('preview.status.error')

  return (
    <section className={css.root} data-game-design-view="" data-phase={state.phase}>
      <header className={css.toolbar}>
        <div className={css.titleBlock}>
          <span className={css.liveDot} data-ready={state.phase === 'ready' || undefined} data-error={state.phase === 'error' || undefined} />
          <div>
            <h2>{t('preview.title')}</h2>
            {state.project !== undefined && (
              <div className={css.project}>
                <span title={state.project.path}>{t('preview.project')}: {state.project.name}</span>
                {state.project.bundledExample && <strong>{t('preview.example')}</strong>}
              </div>
            )}
            <p>{status}</p>
          </div>
        </div>
        <button
          type="button"
          className={css.restart}
          onClick={build}
          disabled={state.phase === 'building' || ['authorizing', 'recording', 'finishing', 'saving'].includes(capture.phase)}
        >
          <RestartIcon />
          {t('control.rebuild')}
        </button>
      </header>

      {state.failure !== undefined && (
        <div className={css.error} role="alert">
          <strong>{t(`error.${state.failure.code}`)}</strong>
          <p>{state.failure.message}</p>
          {state.failure.diagnostics !== '' && <pre>{state.failure.diagnostics}</pre>}
        </div>
      )}

      <div ref={stage} className={css.stage}>
        {state.previewUrl === undefined
          ? (
            <div className={css.placeholder}>
              <span className={css.spinner} aria-hidden="true" />
              <p>{state.phase === 'error' ? t('preview.empty.error') : t('preview.empty.building')}</p>
            </div>
          )
          : (
            <iframe
              ref={frame}
              key={state.previewUrl}
              title={t('preview.title')}
              sandbox="allow-scripts allow-pointer-lock"
              allow="autoplay; fullscreen; gamepad"
              allowFullScreen
              src={state.previewUrl}
              onLoad={() => {
                setState(previous => previous.phase === 'loading'
                  ? { ...previous, phase: 'ready' }
                  : previous)
              }}
            />
          )}
        {state.phase === 'building' && state.previewUrl !== undefined && (
          <div className={css.buildingBadge}><span className={css.spinner} aria-hidden="true" />{t('preview.rebuilding')}</div>
        )}
        <div className={css.keyboardHint}>{t('preview.keyboard')}</div>
      </div>

      <section className={css.capture} aria-label={t('capture.title')} data-game-preview-capture="">
        <div className={css.captureCopy}>
          <h3>{t('capture.title')}</h3>
          <p>{t('capture.description')}</p>
        </div>
        <div className={css.captureActions}>
          <button
            type="button"
            onClick={takeScreenshot}
            disabled={state.phase !== 'ready' || ['authorizing', 'recording', 'finishing', 'saving'].includes(capture.phase)}
          >
            {capture.phase === 'authorizing' && capture.kind === 'screenshot'
              ? t('capture.authorizing')
              : t('capture.screenshot')}
          </button>
          {capture.phase === 'recording' || capture.phase === 'finishing'
            ? (
              <button type="button" data-recording="" onClick={stopRecording} disabled={capture.phase === 'finishing'}>
                {capture.phase === 'finishing' ? t('capture.finishing') : t('capture.stop')}
              </button>
            )
            : (
              <button
                type="button"
                onClick={beginRecording}
                disabled={state.phase !== 'ready' || ['authorizing', 'saving'].includes(capture.phase)}
              >
                {capture.phase === 'authorizing' && capture.kind === 'video'
                  ? t('capture.authorizing')
                  : t('capture.record')}
              </button>
            )}
        </div>
        {capture.phase === 'recording' && <p className={css.recordingStatus} role="status">{t('capture.recording')}</p>}
        {capture.phase === 'saving' && <p className={css.captureStatus} role="status">{t('capture.saving')}</p>}
        {capture.phase === 'saved' && (
          <p className={css.captureStatus} role="status">
            {t(capture.kind === 'screenshot' ? 'capture.saved.screenshot' : 'capture.saved.video')}: {capture.mediaFile}
          </p>
        )}
        {capture.phase === 'error' && <p className={css.captureError} role="alert">{t('capture.error')}: {capture.message}</p>}
      </section>

      <section className={css.telemetry} aria-label={t('telemetry.title')} data-game-preview-telemetry="">
        <header>
          <h3>{t('telemetry.title')}</h3>
          <span data-connected={telemetry.sequence >= 0 || undefined}>
            {telemetry.sequence >= 0 ? t('telemetry.connected') : t('telemetry.waiting')}
          </span>
        </header>
        <div className={css.telemetryGrid}>
          <article>
            <h4>{t('telemetry.state')}</h4>
            {telemetry.state === undefined
              ? <p>{t('telemetry.empty')}</p>
              : <pre>{JSON.stringify(telemetry.state.snapshot, undefined, 2)}</pre>}
            {telemetry.state?.tick !== undefined && <small>{t('telemetry.tick')}: {telemetry.state.tick}</small>}
            {telemetry.state?.stateHash !== undefined && <small>{t('telemetry.hash')}: {telemetry.state.stateHash}</small>}
          </article>
          <article>
            <h4>{t('telemetry.performance')}</h4>
            {telemetry.performance === undefined
              ? <p>{t('telemetry.empty')}</p>
              : (
                <p>{telemetry.performance.fps.toFixed(1)} FPS · {telemetry.performance.frameTimeMs.toFixed(2)} ms</p>
              )}
          </article>
          <article className={css.logs}>
            <h4>{t('telemetry.logs')}</h4>
            {telemetry.logs.length === 0
              ? <p>{t('telemetry.empty')}</p>
              : (
                <ol>{telemetry.logs.slice(-8).map(log => (
                  <li key={log.sequence} data-level={log.level}>[{log.level}] {log.message}</li>
                ))}</ol>
              )}
          </article>
        </div>
      </section>

      <section className={css.feedback} aria-label={t('feedback.title')} data-game-preview-feedback="">
        <div>
          <h3>{t('feedback.title')}</h3>
          <p>{t('feedback.description')}</p>
        </div>
        <label>
          <span>{t('feedback.outcome')}</span>
          <select value={outcome} onChange={(event) => { setOutcome(event.target.value as typeof outcome) }}>
            <option value="pass">{t('feedback.pass')}</option>
            <option value="mixed">{t('feedback.mixed')}</option>
            <option value="fail">{t('feedback.fail')}</option>
          </select>
        </label>
        <label className={css.feedbackNote}>
          <span>{t('feedback.note')}</span>
          <textarea
            value={note}
            maxLength={4_096}
            placeholder={t('feedback.note.placeholder')}
            onChange={(event) => { setNote(event.target.value) }}
          />
        </label>
        <button
          type="button"
          className={css.saveEvidence}
          disabled={state.phase !== 'ready' || evidence.phase === 'saving'}
          onClick={persistEvidence}
        >
          {evidence.phase === 'saving' ? t('feedback.saving') : t('feedback.save')}
        </button>
        {evidence.phase === 'saved' && (
          <p className={css.evidenceStatus} role="status">{t('feedback.saved')}: {evidence.evidenceFile}</p>
        )}
        {evidence.phase === 'error' && (
          <p className={css.evidenceError} role="alert">{t('feedback.error')}: {evidence.message}</p>
        )}
      </section>
    </section>
  )
}
