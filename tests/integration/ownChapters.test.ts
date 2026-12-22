// @vitest-environment node
/**
 * Files with chapters inside (a podcast, a book saved as one MP3 or M4A) keep
 * them in the M4B. The converter made one chapter of each file and dropped
 * them without a word (measured on the live site, Dec 2026). Every chapter in
 * these inputs is a tone of its own, so a marker can be checked against the
 * audio it belongs to.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))

import { placedChapters } from '@/lib/audio/ownChapters'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import { editM4B } from '@/lib/ffmpeg/editM4b'
import {
  META, analyze, asAudioFile, chapteredFile, expectAppleDecodes, expectChaptersMatchAudio, mp3, toneFile, total, type ToneSpec,
} from './helpers'

const tones = (hz: number[], sec: number[], rate = 44100): ToneSpec[] => hz.map((h, i) => mp3(h, rate, 2, sec[i]))
const FIRST = tones([300, 500, 700], [3.3, 2.7, 4.1])
const SECOND = tones([400, 600, 900], [2.6, 3.9, 3.2])
const titles = (specs: ToneSpec[]) => specs.map((t) => `${t.hz} Hz`)
const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

async function audioFiles(files: Array<Promise<File>>) {
  return Promise.all(files.map(async (f, i) => asAudioFile(await f, i)))
}

describe('convertToM4B — files with chapters inside', () => {
  it('keeps the chapters of MP3s, each on its own audio', async () => {
    const files = await audioFiles([chapteredFile(FIRST, 'mp3'), chapteredFile(SECOND, 'mp3')])
    expect(files.map((f) => f.ownChapters?.map((c) => c.startMs))).toEqual([[0, 3300, 6000], [0, 2600, 6500]])
    const result = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    const out = await bytes(result.blob)
    const a = await analyze(out)
    expect(a.decodeErrors).toEqual([])
    expect(a.chapters.map((c) => c.title)).toEqual(titles([...FIRST, ...SECOND]))
    expectChaptersMatchAudio(a, [...FIRST, ...SECOND])
    expectAppleDecodes(out, total([...FIRST, ...SECOND]))
  })

  it('keeps the chapters of M4As that are joined without re-encoding', async () => {
    const m4a = (specs: ToneSpec[]) => chapteredFile(specs.map((t) => ({ ...t, kbps: 64 })), 'm4a')
    const files = await audioFiles([m4a(FIRST), m4a(SECOND)])
    const result = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    expect(result.copied).toBe(true)
    const a = await analyze(await bytes(result.blob))
    expect(a.chapters.map((c) => c.title)).toEqual(titles([...FIRST, ...SECOND]))
    expectChaptersMatchAudio(a, [...FIRST, ...SECOND])
  })

  it('keeps the chapters of an Opus file, next to a file that has none', async () => {
    const lone = mp3(1100, 48000, 2, 3)
    // The engine can read stereo Opus but crashes when it has to make it.
    const inside = FIRST.map((t) => ({ ...t, rate: 48000, channels: 1 as const }))
    const files = await audioFiles([toneFile(lone), chapteredFile(inside, 'opus')])
    expect(files[0].ownChapters).toBeUndefined()
    const result = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    const a = await analyze(await bytes(result.blob))
    expect(a.chapters.map((c) => c.title)).toEqual(['Chapter 1', ...titles(FIRST)])
    expectChaptersMatchAudio(a, [lone, ...inside])
  })

  it('keeps the chapters in the tags of OGG and FLAC files', async () => {
    const mono = (specs: ToneSpec[]) => specs.map((t) => ({ ...t, channels: 1 as const }))
    const files = await audioFiles([chapteredFile(mono(FIRST), 'ogg'), chapteredFile(mono(SECOND), 'flac')])
    expect(files.map((f) => f.ownChapters?.map((c) => c.startMs))).toEqual([[0, 3300, 6000], [0, 2600, 6500]])
    const result = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    const a = await analyze(await bytes(result.blob))
    expect(a.chapters.map((c) => c.title)).toEqual(titles([...FIRST, ...SECOND]))
    expectChaptersMatchAudio(a, [...mono(FIRST), ...mono(SECOND)])
  })

  it('makes one chapter per file when asked, and an update brings the others back without encoding', async () => {
    const files = await audioFiles([chapteredFile(FIRST, 'mp3'), chapteredFile(SECOND, 'mp3')])
    const result = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64, chapterMode: 'perFile' })
    const perFile = await analyze(await bytes(result.blob))
    expect(perFile.chapters.map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2'])
    expect(perFile.chapters[1].startMs).toBeCloseTo(total(FIRST) * 1000, -2)

    // What "Update M4B" does (ConvertButton).
    const updated = await editM4B({
      file: new File([result.blob], 'converted.m4b'),
      chapters: placedChapters(files, 'keep', result.placed),
      metadata: META,
      cover: { mode: 'remove' },
      durationMs: result.durationMs,
    })
    const a = await analyze(await bytes(updated))
    expect(a.chapters.map((c) => c.title)).toEqual(titles([...FIRST, ...SECOND]))
    expectChaptersMatchAudio(a, [...FIRST, ...SECOND])
    expect(a.pcm.length).toBe(perFile.pcm.length)
  })
})
