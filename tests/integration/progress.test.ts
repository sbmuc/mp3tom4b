// @vitest-environment node
/**
 * What the tools say about how far they are, on the real ffmpeg-core. The time
 * left is projected from `fraction` (useEta), so only the step that takes nearly
 * all the time may set it, and it has to move with the audio done. The
 * compressor counted its quick first steps too: a 27-hour book began at
 * "2 minutes left" and took 10. The splitter counted chapters, long or short,
 * and stood still inside one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Where a worker's ffmpeg just said it is in its output (seconds), until the tool has reported it. */
const ffmpegAt = vi.hoisted(() => ({ sec: null as number | null }))

vi.mock('@/lib/ffmpeg/client', async () => {
  const { clientMock } = await import('./nodeFFmpeg')
  return {
    ...clientMock,
    createWorkerFFmpeg: async () => {
      const worker = await clientMock.createWorkerFFmpeg()
      worker.on('progress', ({ time }) => void (ffmpegAt.sec = Math.max(0, time / 1_000_000)))
      return worker
    },
  }
})
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))
// The time left is told from the first report on, not after 8 seconds.
vi.mock('@/lib/format/eta', async (original) => ({ ...(await original<object>()), MIN_MEASURED_MS: 0 }))

import { chapterizeFile } from '@/lib/ffmpeg/chapterize'
import { compressM4B } from '@/lib/ffmpeg/compress'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import { editM4B } from '@/lib/ffmpeg/editM4b'
import { mergeM4B } from '@/lib/ffmpeg/mergeM4b'
import { scanForPauses } from '@/lib/ffmpeg/silence'
import { splitM4B } from '@/lib/ffmpeg/split'
import type { Chapter } from '@/lib/ffmpeg/splitChapters'
import type { ConversionProgress } from '@/types'
import { META, asAudioFile, chapteredFile, channelsFile, headerlessVbrMp3, longToneFile, mp3, tone, toneFile } from './helpers'

beforeEach(() => {
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
})

/** Two short chapters and a long one, which counting chapters would call a third of the work. */
const SPECS = [mp3(440, 44100, 2, 6), mp3(660, 44100, 2, 14), mp3(880, 44100, 2, 100)]
const LENGTH_MS = 120_000
const MARKS = [0, 6_000, 20_000]

let m4b: Promise<File> | null = null
const book = () => (m4b ??= chapteredFile(SPECS, 'm4a').then((f) => new File([f], 'book.m4b')))

/** Everything a run reports. The bar never goes back, and ends full. */
async function watch(run: (onProgress: (p: ConversionProgress) => void) => Promise<unknown>) {
  const all: ConversionProgress[] = []
  await run((p) => all.push(p))
  expect(all.at(-1)).toMatchObject({ status: 'done', percent: 100 })
  expect(all.map((p) => p.percent)).toEqual(all.map((p) => p.percent).sort((a, b) => a - b))
  return all
}

/** The labels of the steps that count for the time left, without their numbers. */
const longSteps = (all: ConversionProgress[]) => [...new Set(all.filter((p) => p.fraction !== undefined).map((p) => p.label.replace(/\d+/g, '#')))]

/** Whether the time left is there as soon as something is done. */
const tellsTimeLeft = (all: ConversionProgress[]) => all.filter((p) => p.fraction).every((p) => p.remainingMs !== undefined)

/**
 * The long step runs from next to nothing to all of it, without going back, and
 * without a report in between that doesn't say how far it is: the clock for the
 * time left would start again there.
 */
function expectWhole(all: ConversionProgress[]) {
  const shares = all.map((p) => p.fraction)
  const step = shares.slice(shares.findIndex((f) => f !== undefined), shares.findLastIndex((f) => f !== undefined) + 1)
  const done = step.filter((f) => f !== undefined)
  expect(done).toEqual(step)
  expect(done.length).toBeGreaterThan(2)
  expect(done[0]).toBeLessThan(0.2)
  expect(done.at(-1)).toBeGreaterThan(0.99)
  expect(done).toEqual([...done].sort((a, b) => a - b))
}

/**
 * With one worker, whose files or pieces are of these lengths (in the order it
 * does them): the bar is where ffmpeg is. ffmpeg's own share goes by the length
 * in the header, and some headers have another one, or none.
 */
async function expectInStep(lengthsSec: number[], run: (onProgress: (p: ConversionProgress) => void) => Promise<unknown>) {
  vi.stubGlobal('navigator', { hardwareConcurrency: 2 })
  const sum = (sec: number[]) => sec.reduce((a, b) => a + b, 0)
  let compared = 0
  await watch((onProgress) =>
    run((p) => {
      onProgress(p)
      const sec = ffmpegAt.sec
      ffmpegAt.sec = null
      if (sec === null || p.fraction === undefined) return
      const done = Number(/\((\d+) of \d+ done\)/.exec(p.label)![1])
      const expected = (sum(lengthsSec.slice(0, done)) + Math.min(sec, lengthsSec[done])) / sum(lengthsSec)
      expect(Math.abs(p.fraction - expected), `${p.label}: ${p.fraction}, ffmpeg is at ${sec} s`).toBeLessThan(0.02)
      compared++
    }),
  )
  expect(compared).toBeGreaterThan(lengthsSec.length)
}

describe('how far a tool says it is', () => {
  it('compressor: the encode of the chapters, with the time left', async () => {
    const file = await book()
    const all = await watch((onProgress) => compressM4B({ file, bitrate: 32, hasCover: false, durationMs: LENGTH_MS, onProgress }))
    expect(longSteps(all)).toEqual(['Compressing chapters… (# of # done)'])
    expectWhole(all)
    expect(tellsTimeLeft(all)).toBe(true)
  })

  it('compressor: a book without chapters', async () => {
    const file = new File([await longToneFile(SPECS, 'm4a')], 'plain.m4b')
    const all = await watch((onProgress) => compressM4B({ file, bitrate: 32, hasCover: false, durationMs: LENGTH_MS, onProgress }))
    expect(longSteps(all)).toEqual(['Compressing audio…'])
    expectWhole(all)
  })

  it('M4B to MP3: each chapter counts for its length, and the bar moves inside it', async () => {
    const file = await book()
    const chapters: Chapter[] = MARKS.map((startMs, i) => ({ title: `Part ${i + 1}`, startMs, endMs: MARKS[i + 1] ?? LENGTH_MS }))
    const all = await watch((onProgress) => splitM4B({ file, bitrate: 64, chapters, meta: {}, onProgress }))
    expect(longSteps(all)).toEqual(['Encoding chapter # of #…'])
    expectWhole(all)
    const last = all.filter((p) => p.label === 'Encoding chapter 3 of 3…')
    expect(last[0].fraction).toBeCloseTo(20 / 120, 2)
    expect(last.filter((p) => p.fraction! > 0.2 && p.fraction! < 0.95).length).toBeGreaterThan(0)
  })

  it('M4B to MP3: a book without chapters', async () => {
    const all = await watch((onProgress) => book().then((file) => splitM4B({ file, bitrate: 64, chapters: [], meta: {}, onProgress })))
    expect(longSteps(all)).toEqual(['Encoding audio…'])
    expectWhole(all)
  })

  it('Add chapters: the encode, in pieces and in one go', async () => {
    const file = await longToneFile(SPECS, 'mp3')
    const add = (chapters: number[], durationMs: number, input: File) =>
      watch((onProgress) =>
        chapterizeFile({
          file: input,
          chapters: chapters.map((startMs, i) => ({ startMs, title: `Part ${i + 1}` })),
          metadata: META,
          cover: { mode: 'remove' },
          bitrate: 32,
          durationMs,
          onProgress,
        }),
      )
    const pieces = await add(MARKS, LENGTH_MS, file)
    expect(longSteps(pieces)).toEqual(['Encoding chapters… (# of # done)'])
    expectWhole(pieces)
    expect(tellsTimeLeft(pieces)).toBe(true)

    const whole = await add([0], LENGTH_MS, file)
    expect(longSteps(whole)).toEqual(['Encoding audiobook…'])
    expectWhole(whole)
  })

  it('Add chapters: a piece counts by its own length, not by the one in its header (FLAC gives the whole file)', async () => {
    const file = await chapteredFile(SPECS, 'flac')
    await expectInStep(SPECS.map((s) => s.sec), (onProgress) =>
      chapterizeFile({
        file,
        chapters: MARKS.map((startMs, i) => ({ startMs, title: `Part ${i + 1}` })),
        metadata: META,
        cover: { mode: 'remove' },
        bitrate: 32,
        durationMs: LENGTH_MS,
        onProgress,
      }),
    )
  })

  it('Add chapters in mono, when the two sides cancel out and it has to be done again', async () => {
    const file = await channelsFile([tone(440), `-${tone(440)}`], 'mp3', { sec: 60 })
    const add = (marks: number[]) => (onProgress: (p: ConversionProgress) => void) =>
      chapterizeFile({
        file,
        chapters: marks.map((startMs, i) => ({ startMs, title: `Part ${i + 1}` })),
        metadata: META,
        cover: { mode: 'remove' },
        bitrate: 32,
        mono: true,
        durationMs: 60_000,
        onProgress,
      })
    // In pieces, each is done again by itself: the bar waits, and doesn't go back.
    expectWhole(await watch(add([0, 25_000])))

    // In one go all of it is: the bar starts over, and the clock for the time left with it.
    const all: ConversionProgress[] = []
    await add([0])((p) => all.push(p))
    const again = all.findIndex((p, i) => p.fraction === undefined && (all[i - 1]?.fraction ?? 0) > 0.99)
    expect(all[again].percent).toBe(all.find((p) => p.fraction !== undefined)!.percent)
    const second = all.slice(again + 1).flatMap((p) => p.fraction ?? [])
    expect(second[0]).toBeLessThan(0.9)
    expect(second.at(-1)).toBeGreaterThan(0.99)
    expect(second).toEqual([...second].sort((a, b) => a - b))
  })

  it('Add chapters: the scan for pauses', async () => {
    const file = await longToneFile(SPECS, 'mp3')
    const all = await watch((onProgress) => scanForPauses(file, { minGapMs: 500, durationMs: LENGTH_MS }, onProgress))
    expect(longSteps(all)).toEqual(['Scanning for silence…'])
    expect(all.at(-2)!.fraction).toBeGreaterThan(0.99)
  })

  it('merger: each file counts for its length', async () => {
    const short = new File([await toneFile({ ...mp3(300, 44100, 2, 20), format: 'm4a' })], 'short.m4b')
    const files = [short, await book()]
    const merge = (reencode: boolean) =>
      watch((onProgress) =>
        mergeM4B({
          files,
          parts: [
            { chapters: [], durationMs: 20_000, title: 'Short' },
            { chapters: [], durationMs: LENGTH_MS, title: 'Long' },
          ],
          metadata: META,
          chapterMode: 'keep',
          cover: { mode: 'remove' },
          reencode,
          bitrate: 32,
          target: { sampleRate: 44100, channels: 2 },
          totalDurationMs: LENGTH_MS + 20_000,
          onProgress,
        }),
      )
    const encoded = await merge(true)
    expect(longSteps(encoded)).toEqual(['Re-encoding part # of #…'])
    expectWhole(encoded)
    expect(encoded.find((p) => p.label === 'Re-encoding part 2 of 2…')!.fraction).toBeCloseTo(20 / 140, 2)
    // Copying is the short half of the work: no time left from that.
    expect(longSteps(await merge(false))).toEqual([])
  })

  it('editor: the copy of the audio', async () => {
    const file = await book()
    const all = await watch((onProgress) =>
      editM4B({ file, chapters: [{ startMs: 0, title: 'One' }], metadata: META, cover: { mode: 'remove' }, durationMs: LENGTH_MS, onProgress }),
    )
    expect(longSteps(all)).toEqual(['Saving changes…'])
  })

  it('converter: the encode of the files, with the time left', async () => {
    const files = await Promise.all(SPECS.map(async (s, i) => asAudioFile(await toneFile(s), i)))
    const all = await watch((onProgress) => convertToM4B({ files, metadata: META, coverFile: null, bitrate: 32, onProgress }))
    expect(longSteps(all)).toEqual(['Encoding files… (# of # done)'])
    expectWhole(all)
    expect(tellsTimeLeft(all)).toBe(true)
  })

  it('converter: an MP3 without a length in its header counts by its real one', async () => {
    const part = await headerlessVbrMp3()
    const files = [await asAudioFile(new File([part, part, part], 'long.mp3'), 0), await asAudioFile(await toneFile(SPECS[1]), 1)]
    const lengths = files.map((f) => f.duration!)
    expect(lengths[0]).toBeCloseTo(90, 0)
    await expectInStep(lengths, (onProgress) => convertToM4B({ files, metadata: META, coverFile: null, bitrate: 32, onProgress }))
  })
})
