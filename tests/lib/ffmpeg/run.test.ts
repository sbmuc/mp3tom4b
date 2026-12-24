import { describe, expect, it } from 'vitest'
import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { FFmpegExitError, runFFmpeg, watchProgress } from '@/lib/ffmpeg/run'

type LogListener = (e: { message: string }) => void

/** An FFmpeg whose exec prints `log` and returns `code`. */
function fakeFFmpeg(code: number, log: string[] = []) {
  const listeners = new Set<LogListener>()
  const ffmpeg = {
    on: (_: 'log', fn: LogListener) => void listeners.add(fn),
    off: (_: 'log', fn: LogListener) => void listeners.delete(fn),
    exec: async () => {
      for (const message of log) listeners.forEach((fn) => fn({ message }))
      return code
    },
  }
  return { ffmpeg: ffmpeg as unknown as FFmpeg, listeners }
}

describe('runFFmpeg', () => {
  it('returns when ffmpeg succeeds and removes its log listener', async () => {
    const { ffmpeg, listeners } = fakeFFmpeg(0, ['size=  1024kB time=00:01:00'])
    await expect(runFFmpeg(ffmpeg, ['-i', 'x'])).resolves.toBeUndefined()
    expect(listeners.size).toBe(0)
  })

  it('throws with the exit code when ffmpeg fails', async () => {
    const { ffmpeg, listeners } = fakeFFmpeg(1, ['Invalid argument'])
    const err = await runFFmpeg(ffmpeg, []).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FFmpegExitError)
    expect((err as FFmpegExitError).code).toBe(1)
    expect((err as FFmpegExitError).kind).toBe('unknown')
    expect((err as Error).message).toBe('ffmpeg exited with code 1')
    expect(listeners.size).toBe(0)
  })

  it('says out of memory when ffmpeg logged an allocation failure', async () => {
    const { ffmpeg } = fakeFFmpeg(1, ['[aac @ 0x1] Error while encoding: Cannot allocate memory'])
    const err = (await runFFmpeg(ffmpeg, []).catch((e: unknown) => e)) as FFmpegExitError
    expect(err.kind).toBe('out_of_memory')
    expect(err.message).toBe('ffmpeg ran out of memory (exit code 1)')
  })

  it('says the input could not be read when ffmpeg logged invalid data', async () => {
    const { ffmpeg } = fakeFFmpeg(1, ['/mnt/in.m4b: Invalid data found when processing input'])
    const err = (await runFFmpeg(ffmpeg, []).catch((e: unknown) => e)) as FFmpegExitError
    expect(err.kind).toBe('unreadable_input')
    expect(err.message).toBe("ffmpeg couldn't read the input (exit code 1)")
  })
})

describe('watchProgress', () => {
  type ProgressListener = (e: { progress: number; time: number }) => void

  /** What is reported when ffmpeg says these things; `time` in seconds, as in its log. */
  function reports(said: Array<{ progress: number; time: number }>, lengthSec?: number) {
    const listeners = new Set<ProgressListener>()
    const ffmpeg = {
      on: (_: 'progress', fn: ProgressListener) => void listeners.add(fn),
      off: (_: 'progress', fn: ProgressListener) => void listeners.delete(fn),
    } as unknown as FFmpeg
    const got: number[] = []
    const stop = watchProgress(ffmpeg, (share) => got.push(share), lengthSec)
    for (const { progress, time } of said) listeners.forEach((fn) => fn({ progress, time: time * 1_000_000 }))
    stop()
    expect(listeners.size).toBe(0)
    return got
  }

  it("passes on ffmpeg's share of the input, never more than all of it", () => {
    expect(reports([{ progress: 0, time: 0 }, { progress: 0.25, time: 30 }, { progress: 1.0002, time: 120 }])).toEqual([0, 0.25, 1])
  })

  it('goes by the length of the piece when a run makes only part of the input', () => {
    expect(reports([{ progress: 0.05, time: 30 }, { progress: 0.1, time: 60 }], 60)).toEqual([0.5, 1])
  })

  it('leaves out the first report of a run in which nothing is written yet', () => {
    // As the shipped core sent it: the largest number there is.
    const nothingYet = { progress: 115_292_150_460.6847, time: 9_223_372_036_854.775 }
    expect(reports([nothingYet, { progress: 0.5, time: 60 }])).toEqual([0.5])
    expect(reports([nothingYet, { progress: 0.5, time: 60 }], 120)).toEqual([0.5])
  })
})
