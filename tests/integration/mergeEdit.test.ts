// @vitest-environment node
/**
 * The M4B merger and chapter editor against the real ffmpeg-core: the inputs
 * are chaptered M4Bs made by the converter, so every chapter is a known tone
 * and each marker can be checked against the audio.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))

import { convertToM4B } from '@/lib/ffmpeg/convert'
import { editM4B } from '@/lib/ffmpeg/editM4b'
import { failureDetails } from '@/lib/ffmpeg/errors'
import { mergeM4B } from '@/lib/ffmpeg/mergeM4b'
import { splitM4B } from '@/lib/ffmpeg/split'
import { probeChapters } from '@/lib/ffmpeg/splitChapters'
import { readZipEntries } from '@/lib/archive/zip'
import { META, analyze, asAudioFile, expectChaptersMatchAudio, mp3, toneFile, type ToneSpec } from './helpers'

async function book(specs: ToneSpec[], title: string): Promise<File> {
  const files = await Promise.all(specs.map(async (s, i) => asAudioFile(await toneFile(s), i)))
  const { blob } = await convertToM4B({ files, metadata: { ...META, title }, coverFile: null, bitrate: 64 })
  return new File([blob], `${title}.m4b`)
}

describe('mergeM4B', () => {
  it('joins two books with every chapter on its audio', async () => {
    const partA = [mp3(440, 44100, 2, 3), mp3(660, 44100, 2, 4)]
    const partB = [mp3(880, 44100, 2, 2.5), mp3(1100, 44100, 2, 3.5)]
    const files = [await book(partA, 'Part A'), await book(partB, 'Part B')]
    // The timelines the merge tool reads from each file when it's dropped in.
    const a = await analyze(new Uint8Array(await files[0].arrayBuffer()))
    const b = await analyze(new Uint8Array(await files[1].arrayBuffer()))
    const durA = a.chapters.at(-1)!.endMs
    const durB = b.chapters.at(-1)!.endMs
    const parts = [
      { title: 'Part A', durationMs: durA, chapters: a.chapters.map((c, i) => ({ ...c, title: `A${i + 1}` })) },
      { title: 'Part B', durationMs: durB, chapters: b.chapters.map((c, i) => ({ ...c, title: `B${i + 1}` })) },
    ]
    const blob = await mergeM4B({
      files, parts, metadata: { ...META, title: 'Merged' }, chapterMode: 'keep', cover: { mode: 'remove' },
      reencode: false, bitrate: 64, target: { sampleRate: 44100, channels: 2 }, totalDurationMs: durA + durB,
    })
    const out = await analyze(new Uint8Array(await blob.arrayBuffer()))
    expect(out.decodeErrors).toEqual([])
    expect(out.chapters.map((c) => c.title)).toEqual(['A1', 'A2', 'B1', 'B2'])
    expect(out.tags.title).toBe('Merged')
    expectChaptersMatchAudio(out, [...partA, ...partB], { maxLeadMs: 130 })
  })

  // ffmpeg refuses a chapter that ends before it starts; the page called that "out of memory".
  it('takes a last mark just past the end of its audio', async () => {
    const files = [await book([mp3(440)], 'Part A'), await book([mp3(660)], 'Part B')]
    const blob = await mergeM4B({
      files,
      parts: [
        { title: 'Part A', durationMs: 3000, chapters: [] },
        { title: 'Part B', durationMs: 3000, chapters: [{ title: 'B1', startMs: 0, endMs: 3000 }, { title: 'The End', startMs: 3004, endMs: 3004 }] },
      ],
      metadata: { ...META, title: 'Merged' }, chapterMode: 'keep', cover: { mode: 'remove' },
      reencode: false, bitrate: 64, target: { sampleRate: 44100, channels: 2 }, totalDurationMs: 6000,
    })
    const out = await analyze(new Uint8Array(await blob.arrayBuffer()))
    expect(out.decodeErrors).toEqual([])
    expect(out.chapters.map((c) => c.title)).toEqual(['Part A', 'B1', 'The End'])
  })

  // The anonymous failure count gets the step a merge stopped at; the message stays as it was.
  it('notes the step a failed merge stopped at', async () => {
    const good = await book([mp3(440)], 'Good')
    const junk = new File([new Uint8Array(8192).fill(7)], 'junk.m4b')
    const err = await mergeM4B({
      files: [good, junk],
      parts: [{ title: 'Good', durationMs: 3000, chapters: [] }, { title: 'Junk', durationMs: 3000, chapters: [] }],
      metadata: { ...META, title: 'Merged' }, chapterMode: 'keep', cover: { mode: 'remove' },
      reencode: false, bitrate: 64, target: { sampleRate: 44100, channels: 2 }, totalDurationMs: 6000,
    }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).not.toBeNull()
    expect(failureDetails(err)).toMatchObject({ step: 'copying' })
  })
})

describe('editM4B', () => {
  // As for the merger: the failure count gets the step the save stopped at.
  it('notes the step a failed save stopped at', async () => {
    const junk = new File([new Uint8Array(8192).fill(7)], 'junk.m4b')
    const err = await editM4B({
      file: junk,
      chapters: [{ startMs: 0, title: 'One' }],
      metadata: { ...META, title: 'Junk' },
      cover: { mode: 'keep' },
      durationMs: 3000,
    }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).not.toBeNull()
    expect(failureDetails(err)).toMatchObject({ step: 'copying' })
  })

  it('renames chapters and retags the book without touching the audio', async () => {
    const specs = [mp3(440), mp3(660), mp3(880)]
    const file = await book(specs, 'Before')
    const before = await analyze(new Uint8Array(await file.arrayBuffer()))
    const blob = await editM4B({
      file,
      chapters: before.chapters.map((c, i) => ({ startMs: c.startMs, title: `Renamed ${i + 1}` })),
      metadata: { ...META, title: 'After' },
      cover: { mode: 'remove' },
      durationMs: before.chapters.at(-1)!.endMs,
    })
    const after = await analyze(new Uint8Array(await blob.arrayBuffer()))
    expect(after.decodeErrors).toEqual([])
    expect(after.chapters.map((c) => c.title)).toEqual(['Renamed 1', 'Renamed 2', 'Renamed 3'])
    expect(after.tags.title).toBe('After')
    expect(after.pcm.length).toBe(before.pcm.length)
    expectChaptersMatchAudio(after, specs)
  })
})

describe('a heading that starts at the same moment as its first chapter', () => {
  it('stays in the book when it is edited, and gets no file of its own when it is split', async () => {
    const specs = [mp3(440, 44100, 2, 3), mp3(660, 44100, 2, 4)]
    const file = await book(specs, 'Parts')
    const [, second] = (await analyze(new Uint8Array(await file.arrayBuffer()))).chapters
    const chapters = [
      { startMs: 0, title: 'Part One' },
      { startMs: 0, title: 'Chapter 1' },
      { startMs: second.startMs, title: 'Part Two' },
      { startMs: second.startMs, title: 'Chapter 2' },
    ]
    const edited = await editM4B({ file, chapters, metadata: META, cover: { mode: 'remove' }, durationMs: 7000 })
    const inBook = await probeChapters(new File([edited], 'edited.m4b'))
    expect(inBook.map(({ startMs, title }) => ({ startMs, title }))).toEqual(chapters)

    // Its MP3 used to have the rest of the book in it.
    const { blob, count } = await splitM4B({ file: new File([edited], 'edited.m4b'), bitrate: 64, chapters: inBook, meta: {} })
    expect(count).toBe(2)
    const zipped = await readZipEntries(blob)
    expect(zipped.map((e) => e.name)).toEqual(['01 - Chapter 1.mp3', '02 - Chapter 2.mp3'])
    // 64 kbps is 8 bytes per ms.
    expect(zipped[0].size / 8).toBeGreaterThan(2900)
    expect(zipped[0].size / 8).toBeLessThan(3300)
  })
})
