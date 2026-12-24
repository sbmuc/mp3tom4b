// @vitest-environment node
/**
 * The M4B compressor's parallel path (split at chapters → re-encode pieces in
 * workers → join) against the real ffmpeg-core. The source is a correctly
 * chaptered M4B made by the converter; after compressing, every chapter marker
 * must still sit on the start of its chapter's audio.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))

import { compressM4B } from '@/lib/ffmpeg/compress'
import { failureDetails } from '@/lib/ffmpeg/errors'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import { editM4B } from '@/lib/ffmpeg/editM4b'
import {
  META,
  TEN_ODD_CHAPTERS,
  analyze,
  asAudioFile,
  expectAppleDecodes,
  expectChaptersMatchAudio,
  longToneFile,
  toneFile,
  total,
} from './helpers'
import { NodeFFmpeg } from './nodeFFmpeg'

// The parallel path only runs with more than one worker; pin the core count so
// the test exercises it on any machine.
beforeAll(() => {
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
})

// Each cut costs a fixed lead (see expectChaptersMatchAudio); what matters is
// that it doesn't grow and the marker never lands after the sound. It was up to
// 122 ms while an MP3's pieces lost their first sound, and is 92 at most now.
const SPLIT_LEAD_MS = 100

describe('compressM4B — parallel path', () => {
  it('keeps every chapter marker on its audio, and keeps titles and tags', async () => {
    const specs = TEN_ODD_CHAPTERS
    const files = await Promise.all(specs.map(async (s, i) => asAudioFile(await toneFile(s), i)))
    const { blob: source } = await convertToM4B({
      files,
      metadata: { ...META, title: 'AC\\DC Live; Part=1' },
      coverFile: null,
      bitrate: 128,
    })

    // Compressing re-encodes the source, so compare against the source's own
    // length (it is already a little longer than the tones: one encode stage).
    const src = await analyze(new Uint8Array(await source.arrayBuffer()))
    const sourceSec = src.pcm.length / src.rate

    const labels: string[] = []
    const blob = await compressM4B({
      file: new File([source], 'book.m4b'),
      bitrate: 64,
      hasCover: false,
      durationMs: total(specs) * 1000,
      onProgress: (p) => labels.push(p.label),
    })
    expect(labels.some((l) => l.startsWith('Compressing chapters'))).toBe(true) // the parallel path ran

    const out = new Uint8Array(await blob.arrayBuffer())
    const a = await analyze(out)
    expect(a.decodeErrors).toEqual([])
    expect(a.stream).toMatch(/6[2-6] kb\/s/)
    expectChaptersMatchAudio(a, specs, { maxLeadMs: SPLIT_LEAD_MS })
    expect(a.chapters.map((c) => c.title)).toEqual(specs.map((_, i) => `Chapter ${i + 1}`))
    expect(a.tags.title).toBe('AC\\DC Live; Part=1')
    expect(a.tags.artist).toBe(META.author)
    expectAppleDecodes(out, sourceSec)
  })

  // Some tools put MP3 audio in an .m4b. The split used to write .m4a pieces,
  // whose muxer refuses MP3: "ffmpeg exited with code 1" before any encoding.
  it('compresses an M4B with MP3 audio inside', async () => {
    const specs = TEN_ODD_CHAPTERS.slice(0, 4)
    const files = await Promise.all(specs.map(async (s, i) => asAudioFile(await toneFile(s), i)))
    const { blob: aac } = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 128 })
    const ff = await NodeFFmpeg.create()
    await ff.writeFile('aac.m4b', new Uint8Array(await aac.arrayBuffer()))
    const made = await ff.run([
      '-i', 'aac.m4b', '-map', '0:a', '-c:a', 'libmp3lame', '-b:a', '128k',
      '-map_metadata', '0', '-map_chapters', '0', '-f', 'mp4', 'mp3.m4b',
    ])
    expect(made.ret).toBe(0)
    const source = new File([new Uint8Array(await ff.readFile('mp3.m4b'))], 'mp3 inside.m4b')
    const src = await analyze(new Uint8Array(await source.arrayBuffer()))
    expect(src.stream).toMatch(/Audio: mp3/)

    const labels: string[] = []
    const blob = await compressM4B({
      file: source,
      bitrate: 64,
      hasCover: false,
      durationMs: total(specs) * 1000,
      onProgress: (p) => labels.push(p.label),
    })
    expect(labels.some((l) => l.startsWith('Compressing chapters'))).toBe(true)

    const out = new Uint8Array(await blob.arrayBuffer())
    const a = await analyze(out)
    expect(a.decodeErrors).toEqual([])
    expect(a.stream).toMatch(/Audio: aac.*6[2-6] kb\/s/)
    expect(a.chapters.map((c) => c.title)).toEqual(specs.map((_, i) => `Chapter ${i + 1}`))
    expectAppleDecodes(out, src.pcm.length / src.rate)
  })

  // It read a piece for every chapter, but the split makes none for a mark past
  // the last sound ("FS error"). A file's length can say a little more than it has.
  it('keeps a mark for the end, and a heading that starts with its first chapter', async () => {
    const specs = TEN_ODD_CHAPTERS.slice(0, 3)
    const audio = new File([await longToneFile(specs, 'm4a')], 'book.m4b')
    const lengthMs = Math.round(total(specs) * 1000)
    const marks = [0, 0, 3300, 3300, 8000, lengthMs + 15]
    const chapters = marks.map((startMs, i) => ({ startMs, title: `Mark ${i + 1}` }))
    const book = await editM4B({ file: audio, chapters, metadata: META, cover: { mode: 'remove' }, durationMs: lengthMs + 50 })
    const blob = await compressM4B({ file: new File([book], 'book.m4b'), bitrate: 48, hasCover: false, durationMs: lengthMs })
    const a = await analyze(new Uint8Array(await blob.arrayBuffer()))
    expect(a.decodeErrors).toEqual([])
    expect(a.chapters.map((c) => c.title)).toEqual(chapters.map((c) => c.title))
    a.chapters.forEach((c, i) => expect(Math.abs(c.startMs - marks[i]), c.title).toBeLessThan(SPLIT_LEAD_MS))
    expect(a.chapters[1].startMs).toBe(a.chapters[0].startMs)
    expect(a.chapters[3].startMs).toBe(a.chapters[2].startMs)
  })

  // The anonymous failure count gets the step a compression stopped at; the message stays as it was.
  it('notes the step a failed compression stopped at', async () => {
    const junk = new File([new Uint8Array(8192).fill(7)], 'junk.m4b')
    const err = await compressM4B({ file: junk, bitrate: 64, hasCover: false }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).not.toBeNull()
    expect(failureDetails(err)).toMatchObject({ step: 'encoding' })
  })
})
