// @vitest-environment node
/**
 * The "Mono" option against the real ffmpeg-core, in the three tools that have
 * it: one channel with both sides in it, as loud as the source, and never
 * silent. That last one is about recordings whose right channel holds the left
 * one upside down: mixed as they are, they cancel out (see mono.ts).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))

import { chapterizeFile } from '@/lib/ffmpeg/chapterize'
import { compressM4B } from '@/lib/ffmpeg/compress'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import { META, analyze, asAudioFile, channelsFile, loudness, mp3, tone, toneFile, toneLevel, type Analysis } from './helpers'

// The tools' parallel paths only run with more than one worker.
beforeAll(() => {
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
})

const LEFT = tone(440)
const RIGHT = tone(700)
const UPSIDE_DOWN = `-${LEFT}`
/** The RMS of one `tone`. */
const TONE_RMS = 0.25 / Math.SQRT2

/** The middle of a chapter, clear of the joins. */
const middle = (a: Analysis, i: number) => [a.chapters[i].startMs + 500, a.chapters[i].endMs - 500] as const

/** Within 10%: the MP3 encoder alone takes off 5%, a wrong mix adds 41% or leaves nothing. */
function expectLevel(level: number, expected: number) {
  expect(level).toBeGreaterThan(expected * 0.9)
  expect(level).toBeLessThan(expected * 1.1)
}

function expectBothSides(a: Analysis, chapter: number) {
  // Half of each side: as loud as they were together.
  expectLevel(toneLevel(a, 440, ...middle(a, chapter)), 0.125)
  expectLevel(toneLevel(a, 700, ...middle(a, chapter)), 0.125)
}

async function convert(files: File[], mono: boolean, o: { bitrate?: 64 | 128; sourceChannels?: number } = {}) {
  const read = await Promise.all(files.map(asAudioFile))
  return convertToM4B({
    files: o.sourceChannels ? read.map((f) => ({ ...f, sourceChannels: o.sourceChannels })) : read,
    metadata: META,
    coverFile: null,
    bitrate: o.bitrate ?? 64,
    mono,
  })
}
const read = async (blob: Blob) => analyze(new Uint8Array(await blob.arrayBuffer()))

describe('mono: the converter', () => {
  it('puts both sides in one channel, as loud as the source', async () => {
    const files = [await channelsFile([LEFT, RIGHT], 'mp3'), await channelsFile([LEFT, LEFT], 'mp3'), await toneFile(mp3(440, 44100, 1))]
    const a = await read((await convert(files, true)).blob)
    expect(a.decodeErrors).toEqual([])
    expect(a.stream).toMatch(/44100 Hz, mono/)
    expectBothSides(a, 0)
    expectLevel(loudness(a, ...middle(a, 1)), TONE_RMS)
    // A mono file among them isn't made any quieter (its tone is an eighth of full scale).
    expectLevel(toneLevel(a, 440, ...middle(a, 2)), 0.125)
  })

  it('turns the right channel over when it holds the left one upside down', async () => {
    const files = [await channelsFile([LEFT, UPSIDE_DOWN], 'mp3'), await channelsFile([LEFT, RIGHT], 'mp3')]
    const a = await read((await convert(files, true)).blob)
    expectLevel(loudness(a, ...middle(a, 0)), TONE_RMS)
    expectBothSides(a, 1)
  })

  it('re-encodes stereo AAC it would have joined as it is, and joins mono AAC', async () => {
    const stereo = [await channelsFile([LEFT, RIGHT], 'm4a'), await channelsFile([RIGHT, LEFT], 'm4a')]
    expect((await convert(stereo, false)).copied).toBe(true)
    const mixed = await convert(stereo, true)
    expect(mixed.copied).toBe(false)
    expect((await read(mixed.blob)).stream).toMatch(/mono/)

    const mono = [await channelsFile([LEFT], 'm4a'), await channelsFile([RIGHT], 'm4a')]
    expect((await convert(mono, true)).copied).toBe(true)
    // Also when the header doesn't say that they are mono.
    expect((await convert(mono, true, { bitrate: 64, sourceChannels: 2 })).copied).toBe(true)
  })

  it('keeps mono AAC mono when it is encoded again, without being asked', async () => {
    const files = [await channelsFile([LEFT], 'm4a', { kbps: 128 }), await channelsFile([RIGHT], 'm4a', { kbps: 128 })]
    const result = await convert(files, false)
    expect(result.copied).toBe(false)
    expect((await read(result.blob)).stream).toMatch(/44100 Hz, mono/)
  })
})

describe('mono: the compressor and Add chapters', () => {
  /** A stereo M4B of two chapters; in the first the channels cancel out. */
  const stereoBook = async () =>
    new File([(await convert([await channelsFile([LEFT, UPSIDE_DOWN], 'wav'), await channelsFile([LEFT, RIGHT], 'wav')], false, { bitrate: 128 })).blob], 'book.m4b')

  it('compresses a book with chapters, each judged on its own', async () => {
    const labels: string[] = []
    const blob = await compressM4B({ file: await stereoBook(), bitrate: 48, mono: true, hasCover: false, onProgress: (p) => labels.push(p.label) })
    expect(labels.some((l) => l.startsWith('Compressing chapters'))).toBe(true) // side by side
    const a = await read(blob)
    expect(a.decodeErrors).toEqual([])
    expect(a.stream).toMatch(/44100 Hz, mono/)
    expectLevel(loudness(a, ...middle(a, 0)), TONE_RMS)
    expectBothSides(a, 1)
  })

  it('compresses a book without chapters', async () => {
    const file = await channelsFile([LEFT, UPSIDE_DOWN], 'm4a', { kbps: 128 })
    const a = await read(await compressM4B({ file, bitrate: 48, mono: true, hasCover: false }))
    expect(a.stream).toMatch(/44100 Hz, mono/)
    expectLevel(loudness(a, 500, 2500), TONE_RMS)
  })

  it('adds chapters to a file', async () => {
    const make = (mono: boolean) => async (file: File) =>
      read(
        await chapterizeFile({
          file,
          chapters: [{ startMs: 0, title: 'One' }, { startMs: 4000, title: 'Two' }],
          metadata: META,
          cover: { mode: 'remove' },
          bitrate: 64,
          mono,
          durationMs: 8000,
        }),
      )
    const both = await make(true)(await channelsFile([LEFT, RIGHT], 'mp3', { sec: 8 }))
    expect(both.stream).toMatch(/44100 Hz, mono/)
    expect(both.chapters).toHaveLength(2)
    expectBothSides(both, 0)
    expectBothSides(both, 1)
    const cancelled = await make(true)(await channelsFile([LEFT, UPSIDE_DOWN], 'mp3', { sec: 8 }))
    expectLevel(loudness(cancelled, ...middle(cancelled, 1)), TONE_RMS)
    // Without the option it stays stereo.
    expect((await make(false)(await channelsFile([LEFT, RIGHT], 'mp3', { sec: 8 }))).stream).toMatch(/stereo/)
  })
})
