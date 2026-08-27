/** Explicit browser screen-share capture without reading the opaque game iframe. */

/** Host-advertised limits applied before an upload is attempted. */
export interface GameScreenCaptureLimits {
  maxScreenshotBytes: number
  maxRecordingBytes: number
  maxRecordingDurationMs: number
}

/** One PNG frame produced from the user-selected display surface. */
export interface GameScreenScreenshot {
  blob: Blob
  width: number
  height: number
}

/** One completed WebM recording produced from the user-selected display surface. */
export interface GameScreenRecordingResult extends GameScreenScreenshot {
  durationMs: number
}

/** Active recording whose completion covers button, browser, limit, and track-end stops. */
export interface GameScreenRecording {
  finished: Promise<GameScreenRecordingResult>
  /** Request a normal stop; completion arrives through {@link finished}. */
  stop(): void
  /** Stop tracks and contain completion when the owning view is discarded. */
  cancel(): void
}

interface CropTargetFactory {
  fromElement: (element: Element) => Promise<unknown>
}

function captureMediaDevices(): MediaDevices {
  const mediaDevices = Reflect.get(navigator, 'mediaDevices') as Partial<MediaDevices> | undefined
  if (mediaDevices?.getDisplayMedia === undefined) {
    throw new Error('This browser does not provide screen capture.')
  }
  return mediaDevices as MediaDevices
}

async function cropWhenSupported(stream: MediaStream, element: HTMLElement): Promise<void> {
  const track = stream.getVideoTracks()[0]
  const factory = (globalThis as typeof globalThis & { CropTarget?: CropTargetFactory }).CropTarget
  const cropTo = track === undefined
    ? undefined
    : Reflect.get(track, 'cropTo') as ((target: unknown) => Promise<void>) | undefined
  if (cropTo === undefined || factory === undefined) return
  await cropTo.call(track, await factory.fromElement(element))
}

async function captureStream(element: HTMLElement): Promise<MediaStream> {
  const stream = await captureMediaDevices().getDisplayMedia({ video: true, audio: false })
  try {
    await cropWhenSupported(stream, element)
  } catch {
    // Region Capture can reject when the player selected a window or screen;
    // the explicitly selected full surface remains valid capture authority.
  }
  return stream
}

async function videoFor(stream: MediaStream): Promise<HTMLVideoElement> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  await new Promise<void>((resolve, reject) => {
    video.addEventListener('loadedmetadata', () => { resolve() }, { once: true })
    video.addEventListener('error', () => { reject(new Error('The selected display surface could not be decoded.')) }, { once: true })
  })
  await video.play()
  if (video.videoWidth < 1 || video.videoHeight < 1) {
    throw new Error('The selected display surface has no video dimensions.')
  }
  return video
}

function pngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('The browser could not encode the screenshot.'))
      else resolve(blob)
    }, 'image/png')
  })
}

/**
 * Ask the player to select a display surface and encode its current frame as PNG.
 * Region Capture crops to the Game stage when supported; other browsers retain the selected surface.
 * @param element - Game stage offered to the optional Region Capture API.
 * @param maximumBytes - Host-advertised complete PNG limit.
 * @returns encoded screenshot and captured dimensions.
 */
export async function captureGameScreenshot(element: HTMLElement, maximumBytes: number): Promise<GameScreenScreenshot> {
  const stream = await captureStream(element)
  try {
    const video = await videoFor(stream)
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('The browser could not create a screenshot canvas.')
    context.drawImage(video, 0, 0)
    const blob = await pngBlob(canvas)
    if (blob.size > maximumBytes) throw new Error('The screenshot exceeds the Host upload limit.')
    return { blob, width: canvas.width, height: canvas.height }
  } finally {
    for (const track of stream.getTracks()) track.stop()
  }
}

function recordingMimeType(): string {
  for (const candidate of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate
  }
  throw new Error('This browser cannot encode WebM screen recordings.')
}

/**
 * Ask the player to select a display surface and begin a bounded WebM recording.
 * @param element - Game stage offered to the optional Region Capture API.
 * @param limits - Host-advertised byte and duration limits.
 * @returns an active recording with one shared completion promise.
 */
export async function startGameScreenRecording(
  element: HTMLElement,
  limits: GameScreenCaptureLimits,
): Promise<GameScreenRecording> {
  const stream = await captureStream(element)
  let video: HTMLVideoElement
  try {
    video = await videoFor(stream)
  } catch (error) {
    for (const track of stream.getTracks()) track.stop()
    throw error
  }
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream, { mimeType: recordingMimeType() })
  } catch (error) {
    for (const track of stream.getTracks()) track.stop()
    throw error
  }
  const chunks: Blob[] = []
  let byteLength = 0
  let limitError: Error | undefined
  let cancelled = false
  const startedAt = performance.now()
  let finish!: (value: GameScreenRecordingResult) => void
  let fail!: (error: Error) => void
  const finished = new Promise<GameScreenRecordingResult>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  const stop = (): void => {
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const timer = window.setTimeout(stop, limits.maxRecordingDurationMs)
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size === 0) return
    byteLength += event.data.size
    chunks.push(event.data)
    if (byteLength > limits.maxRecordingBytes) {
      limitError = new Error('The recording exceeds the Host upload limit.')
      stop()
    }
  })
  recorder.addEventListener('error', () => {
    limitError = new Error('The browser screen recorder failed.')
    stop()
  })
  recorder.addEventListener('stop', () => {
    window.clearTimeout(timer)
    for (const track of stream.getTracks()) track.stop()
    if (cancelled) {
      fail(new Error('The screen recording was cancelled.'))
      return
    }
    if (limitError !== undefined) {
      fail(limitError)
      return
    }
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt))
    const blob = new Blob(chunks, { type: 'video/webm' })
    if (blob.size < 1) {
      fail(new Error('The screen recording contains no video bytes.'))
      return
    }
    finish({ blob, width: video.videoWidth, height: video.videoHeight, durationMs })
  }, { once: true })
  for (const track of stream.getVideoTracks()) track.addEventListener('ended', stop, { once: true })
  recorder.start(1_000)
  return {
    finished,
    stop,
    cancel() {
      cancelled = true
      window.clearTimeout(timer)
      stop()
      for (const track of stream.getTracks()) track.stop()
      void finished.catch(() => undefined)
    },
  }
}
