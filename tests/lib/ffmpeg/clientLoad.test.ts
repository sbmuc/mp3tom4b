import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in for @ffmpeg/ffmpeg: load() succeeds unless told otherwise, at once
// or (`hold`) when the test says so, and terminate() ends it.
const loadBehaviour = { fail: false, hold: false }
interface Engine {
  terminated: boolean
  finishLoad: () => void
}
const engines: Engine[] = []
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class implements Engine {
    terminated = false
    finishLoad = () => {}
    private abortLoad = () => {}
    constructor() {
      engines.push(this)
    }
    async load() {
      if (loadBehaviour.fail) throw new Error('worker import failed')
      if (!loadBehaviour.hold) return
      await new Promise<void>((resolve, reject) => {
        this.finishLoad = resolve
        this.abortLoad = () => reject(new Error('called FFmpeg.terminate()'))
      })
    }
    terminate() {
      this.terminated = true
      this.abortLoad()
    }
  },
}))

import { createWorkerFFmpeg, getFFmpeg, isFFmpegLoaded, terminateFFmpeg } from '@/lib/ffmpeg/client'
import { ENGINE_DOWNLOAD_FAILED, EngineLoadError, failureReason, humanizeFfmpegError } from '@/lib/ffmpeg/errors'

const okResponse = () => new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 })

beforeEach(() => {
  terminateFFmpeg()
  Object.assign(loadBehaviour, { fail: false, hold: false })
  engines.length = 0
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  URL.createObjectURL = vi.fn(() => 'blob:core')
})
afterEach(() => vi.unstubAllGlobals())

describe('getFFmpeg when the engine download fails', () => {
  it('rejects with an EngineLoadError when offline, and the message says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    const err = await getFFmpeg().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EngineLoadError)
    expect(humanizeFfmpegError(err)).toBe(ENGINE_DOWNLOAD_FAILED)
    expect(failureReason(err)).toBe('engine_download')
  })

  it('treats an HTTP error as a failed download, not as a broken engine', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>blocked</html>', { status: 403 })))
    const err = await getFFmpeg().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EngineLoadError)
    expect((err as Error).message).toContain('HTTP 403')
    expect((err as EngineLoadError).kind).toBe('http_403')
  })

  it('tells a download that broke off from one that never got an answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    expect(((await getFFmpeg().catch((e: unknown) => e)) as EngineLoadError).kind).toBe('network')
    const broken = okResponse()
    broken.arrayBuffer = () => Promise.reject(new TypeError('network error'))
    vi.stubGlobal('fetch', vi.fn(async () => broken))
    expect(((await getFFmpeg().catch((e: unknown) => e)) as EngineLoadError).kind).toBe('interrupted')
  })

  it('tries again on the next call instead of keeping the failed attempt', async () => {
    const fetchMock = vi.fn(async (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch')))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getFFmpeg()).rejects.toBeInstanceOf(EngineLoadError)
    fetchMock.mockImplementation(async () => okResponse())
    await expect(getFFmpeg()).resolves.toBeTruthy()
  })

  it('forgets a load that failed after the download too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    loadBehaviour.fail = true
    await expect(getFFmpeg()).rejects.toThrow('worker import failed')
    loadBehaviour.fail = false
    await expect(getFFmpeg()).resolves.toBeTruthy()
  })
})

describe('stopping everything while an engine loads', () => {
  const STOPPED = 'called FFmpeg.terminate()'
  const started = (n: number) => vi.waitFor(() => expect(engines).toHaveLength(n))
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    loadBehaviour.hold = true
  })

  it('ends the wait for it at once, as it does a running command', async () => {
    // It didn't: a cancelled conversion went on when the engine had loaded.
    const run = getFFmpeg()
    const other = getFFmpeg()
    terminateFFmpeg()
    const err = await run.catch((e: unknown) => e)
    expect((err as Error).message).toBe(STOPPED)
    expect(failureReason(err)).toBe('engine_stopped')
    await expect(other).rejects.toThrow(STOPPED)
  })

  it('keeps that engine for the next run', async () => {
    const run = getFFmpeg()
    await started(1)
    terminateFFmpeg()
    await expect(run).rejects.toThrow(STOPPED)
    engines[0].finishLoad()
    await vi.waitFor(() => expect(isFFmpegLoaded()).toBe(true))
    expect(await getFFmpeg()).toBe(engines[0])
    expect(engines).toHaveLength(1)
    expect(engines[0].terminated).toBe(false)
  })

  it.each([['first', [0, 1]], ['last', [1, 0]]])('leaves the place to a load begun since, also when it is ready %s', async (_, order) => {
    // The last one ready got it: a run had its parts in the one engine and
    // joined them in the other ("joining chapters: ffmpeg exited with code 1").
    const cancelled = getFFmpeg()
    await started(1)
    terminateFFmpeg()
    await expect(cancelled).rejects.toThrow(STOPPED)
    const run = getFFmpeg()
    await started(2)
    for (const i of order) {
      engines[i].finishLoad()
      if (i === 0) await vi.waitFor(() => expect(engines[0].terminated).toBe(true))
      else await run
    }
    expect(await run).toBe(engines[1])
    expect(await getFFmpeg()).toBe(engines[1])
    expect(engines[1].terminated).toBe(false)
  })

  it('stops the encoders that were loading, or waiting their turn to', async () => {
    loadBehaviour.hold = false
    await getFFmpeg()
    loadBehaviour.hold = true
    const encoders = [createWorkerFFmpeg(), createWorkerFFmpeg(), createWorkerFFmpeg()]
    await started(2) // they load one at a time
    terminateFFmpeg()
    for (const r of await Promise.allSettled(encoders)) expect(r).toMatchObject({ status: 'rejected', reason: { message: STOPPED } })
    expect(engines).toHaveLength(2)
    expect(engines[1].terminated).toBe(true)

    // And the next run gets its own.
    loadBehaviour.hold = false
    const encoder = await createWorkerFFmpeg()
    expect(encoder).toBe(engines[3])
    expect(engines[3].terminated).toBe(false)
  })
})
