// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  captureGameScreenshot, startGameScreenRecording,
} from '../src/client/screen-capture.ts'

const mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
const mediaRecorderDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
const cropTargetDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'CropTarget')

interface SurfaceOptions {
  crop?: (target: unknown) => Promise<void>
  cropFactory?: (element: Element) => Promise<unknown>
  event?: 'loadedmetadata' | 'error'
  width?: number
  height?: number
  context?: object | null
  png?: Blob | null
  videoTracks?: number
}

interface SurfaceFixture {
  track: MediaStreamTrack & EventTarget & { stop: ReturnType<typeof vi.fn> }
  stream: MediaStream
  display: ReturnType<typeof vi.fn>
  drawImage: ReturnType<typeof vi.fn>
}

function restoreProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, key)
  else Object.defineProperty(target, key, descriptor)
}

function installSurface(options: SurfaceOptions = {}): SurfaceFixture {
  const track = new EventTarget() as SurfaceFixture['track'] & { cropTo?: (target: unknown) => Promise<void> }
  track.stop = vi.fn<() => void>()
  if (options.crop !== undefined) track.cropTo = options.crop
  const videoTracks = options.videoTracks === 0 ? [] : [track]
  const stream = {
    getVideoTracks: vi.fn(() => videoTracks),
    getTracks: vi.fn(() => [track]),
  } as unknown as MediaStream
  const display = vi.fn(async () => stream)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: display },
  })
  if (options.cropFactory !== undefined) {
    Object.defineProperty(globalThis, 'CropTarget', {
      configurable: true,
      value: { fromElement: options.cropFactory },
    })
  } else {
    Reflect.deleteProperty(globalThis, 'CropTarget')
  }

  // oxlint-disable-next-line typescript/no-deprecated -- Preserve the broad DOM overload for React's non-capture elements.
  const nativeCreate = document.createElement.bind(document)
  const video = nativeCreate('video')
  Object.defineProperties(video, {
    videoWidth: { configurable: true, value: options.width ?? 640 },
    videoHeight: { configurable: true, value: options.height ?? 360 },
    srcObject: {
      configurable: true,
      set() {
        queueMicrotask(() => { video.dispatchEvent(new Event(options.event ?? 'loadedmetadata')) })
      },
    },
  })
  video.play = vi.fn(async () => undefined)
  const canvas = nativeCreate('canvas')
  const drawImage = vi.fn()
  Object.defineProperty(canvas, 'getContext', {
    configurable: true,
    value: vi.fn(() => options.context === null ? null : { drawImage }),
  })
  Object.defineProperty(canvas, 'toBlob', {
    configurable: true,
    value: vi.fn((callback: BlobCallback) => {
      callback(options.png === undefined ? new Blob(['png'], { type: 'image/png' }) : options.png)
    }),
  })
  vi.spyOn(document, 'createElement').mockImplementation((name: string) => {
    if (name === 'video') return video
    if (name === 'canvas') return canvas
    return nativeCreate(name)
  })
  return { track, stream, display, drawImage }
}

class FakeMediaRecorder extends EventTarget {
  static readonly instances: FakeMediaRecorder[] = []
  static support = new Set(['video/webm;codecs=vp9'])
  static isTypeSupported(type: string): boolean {
    return FakeMediaRecorder.support.has(type)
  }

  state: RecordingState = 'inactive'
  readonly start = vi.fn((_timeslice?: number) => { this.state = 'recording' })
  readonly stop = vi.fn(() => {
    if (this.state === 'inactive') return
    this.state = 'inactive'
    this.dispatchEvent(new Event('stop'))
  })

  constructor(
    readonly stream: MediaStream,
    readonly options: MediaRecorderOptions,
  ) {
    super()
    FakeMediaRecorder.instances.push(this)
  }

  data(blob: Blob): void {
    const event = new Event('dataavailable') as BlobEvent
    Object.defineProperty(event, 'data', { value: blob })
    this.dispatchEvent(event)
  }

  fail(): void {
    this.dispatchEvent(new Event('error'))
  }
}

function installRecorder(supported = ['video/webm;codecs=vp9']): void {
  FakeMediaRecorder.instances.length = 0
  FakeMediaRecorder.support = new Set(supported)
  Object.defineProperty(globalThis, 'MediaRecorder', {
    configurable: true,
    value: FakeMediaRecorder,
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  restoreProperty(navigator, 'mediaDevices', mediaDevicesDescriptor)
  restoreProperty(globalThis, 'MediaRecorder', mediaRecorderDescriptor)
  restoreProperty(globalThis, 'CropTarget', cropTargetDescriptor)
})

describe('captureGameScreenshot', () => {
  it('requires explicit browser screen-capture support', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    await expect(captureGameScreenshot(document.body, 10)).rejects.toThrow(/does not provide screen capture/)
  })

  it('crops when supported, encodes PNG, and always stops the selected surface', async () => {
    const crop = vi.fn(async () => undefined)
    const target = {}
    const cropFactory = vi.fn(async () => target)
    const fixture = installSurface({ crop, cropFactory })
    const result = await captureGameScreenshot(document.body, 10)
    expect(result).toMatchObject({ width: 640, height: 360 })
    expect(result.blob.type).toBe('image/png')
    expect(fixture.display).toHaveBeenCalledWith({ video: true, audio: false })
    expect(cropFactory).toHaveBeenCalledWith(document.body)
    expect(crop).toHaveBeenCalledWith(target)
    expect(fixture.drawImage).toHaveBeenCalledTimes(1)
    expect(fixture.track.stop).toHaveBeenCalledTimes(1)
  })

  it('retains the selected full surface when Region Capture is absent or rejects', async () => {
    const absent = installSurface({ videoTracks: 0 })
    await expect(captureGameScreenshot(document.body, 10)).resolves.toMatchObject({ width: 640 })
    expect(absent.track.stop).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
    const rejected = installSurface({
      crop: vi.fn(async () => { throw new Error('not a tab') }),
      cropFactory: vi.fn(async () => ({})),
    })
    await expect(captureGameScreenshot(document.body, 10)).resolves.toMatchObject({ height: 360 })
    expect(rejected.track.stop).toHaveBeenCalledTimes(1)
  })

  it('rejects decode, dimension, canvas, encoder, and upload-limit failures', async () => {
    const cases: Array<[SurfaceOptions, RegExp]> = [
      [{ event: 'error' }, /could not be decoded/],
      [{ width: 0 }, /no video dimensions/],
      [{ context: null }, /screenshot canvas/],
      [{ png: null }, /could not encode/],
      [{ png: new Blob(['too large'], { type: 'image/png' }) }, /upload limit/],
    ]
    for (const [options, message] of cases) {
      const fixture = installSurface(options)
      await expect(captureGameScreenshot(document.body, 1)).rejects.toThrow(message)
      expect(fixture.track.stop).toHaveBeenCalled()
      vi.restoreAllMocks()
    }
  })
})

describe('startGameScreenRecording', () => {
  const limits = { maxScreenshotBytes: 10, maxRecordingBytes: 10, maxRecordingDurationMs: 1_000 }

  it('records non-empty WebM chunks and stops on the selected track ending', async () => {
    const fixture = installSurface()
    installRecorder()
    const active = await startGameScreenRecording(document.body, limits)
    const recorder = FakeMediaRecorder.instances[0]!
    expect(recorder.options).toEqual({ mimeType: 'video/webm;codecs=vp9' })
    expect(recorder.start).toHaveBeenCalledWith(1_000)
    recorder.data(new Blob([], { type: 'video/webm' }))
    recorder.data(new Blob(['webm'], { type: 'video/webm' }))
    fixture.track.dispatchEvent(new Event('ended'))
    await expect(active.finished).resolves.toMatchObject({ width: 640, height: 360, durationMs: 1 })
    expect(fixture.track.stop).toHaveBeenCalled()
    active.stop()
  })

  it('selects the first supported WebM fallback and cleans up unsupported encoders', async () => {
    const fixture = installSurface()
    installRecorder(['video/webm'])
    const active = await startGameScreenRecording(document.body, limits)
    expect(FakeMediaRecorder.instances[0]?.options.mimeType).toBe('video/webm')
    active.cancel()
    await expect(active.finished).rejects.toThrow(/cancelled/)
    expect(fixture.track.stop).toHaveBeenCalled()

    vi.restoreAllMocks()
    const unsupported = installSurface()
    installRecorder([])
    await expect(startGameScreenRecording(document.body, limits)).rejects.toThrow(/cannot encode WebM/)
    expect(unsupported.track.stop).toHaveBeenCalled()
  })

  it('rejects decoder, byte-limit, recorder, and empty-recording failures', async () => {
    installRecorder()
    const decoded = installSurface({ event: 'error' })
    await expect(startGameScreenRecording(document.body, limits)).rejects.toThrow(/could not be decoded/)
    expect(decoded.track.stop).toHaveBeenCalled()
    vi.restoreAllMocks()

    installSurface()
    installRecorder()
    let active = await startGameScreenRecording(document.body, { ...limits, maxRecordingBytes: 1 })
    FakeMediaRecorder.instances[0]!.data(new Blob(['large'], { type: 'video/webm' }))
    await expect(active.finished).rejects.toThrow(/upload limit/)
    vi.restoreAllMocks()

    installSurface()
    installRecorder()
    active = await startGameScreenRecording(document.body, limits)
    FakeMediaRecorder.instances[0]!.fail()
    await expect(active.finished).rejects.toThrow(/recorder failed/)
    vi.restoreAllMocks()

    installSurface()
    installRecorder()
    active = await startGameScreenRecording(document.body, limits)
    active.stop()
    await expect(active.finished).rejects.toThrow(/no video bytes/)
  })

  it('stops automatically at the advertised duration limit', async () => {
    vi.useFakeTimers()
    installSurface()
    installRecorder()
    const active = await startGameScreenRecording(document.body, { ...limits, maxRecordingDurationMs: 5 })
    FakeMediaRecorder.instances[0]!.data(new Blob(['webm'], { type: 'video/webm' }))
    await vi.advanceTimersByTimeAsync(5)
    await expect(active.finished).resolves.toMatchObject({ width: 640, height: 360 })
  })
})
