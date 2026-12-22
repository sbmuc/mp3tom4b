/**
 * The converter on real MP3 rips: two very different encodings of the same
 * kind of book, one with chapter titles in the tags and one without.
 */
import { describe, expect, it } from 'vitest'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import {
  BOOKS, CHAMBER_M4B, FULL, HAVE_FILES, META, asDropped, audioStream, bookInfo, chapterMp3s, expectChaptersMatchSources, meanVolume, realFile,
} from './files'

const pick = (paths: string[], n: number) => (FULL ? paths : paths.slice(0, n))

describe.skipIf(!HAVE_FILES)('convertToM4B on real MP3 rips', () => {
  it('Goblet of Fire (44.1 kHz stereo): chapter titles from the tags, every chapter on its source', async () => {
    const files = await asDropped(await Promise.all(pick(chapterMp3s(BOOKS.goblet), 4).map(realFile)))
    expect(files.slice(0, 2).map((f) => f.chapterTitle)).toEqual(['The Riddle House', 'The Scar'])

    const { blob: out } = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    const book = await bookInfo(out)
    expectChaptersMatchSources(book, files)
    expect(await audioStream(out)).toMatch(/^aac \(LC\).*44100 Hz, stereo/)
    expect(book.title).toBe(META.title)
  })

  it('Goblet of Fire in mono: one channel, as loud as the rip', async () => {
    const files = await asDropped([await realFile(chapterMp3s(BOOKS.goblet)[1])])
    const { blob: out } = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64, mono: true })
    expectChaptersMatchSources(await bookInfo(out), files)
    expect(await audioStream(out)).toMatch(/44100 Hz, mono/)
    expect(Math.abs((await meanVolume(out)) - (await meanVolume(files[0].file)))).toBeLessThan(0.5)
  })

  it('Order of the Phoenix (22 kHz mono, no title tags, track tags out of order): order and titles from the filenames', async () => {
    const files = await asDropped(await Promise.all(pick(chapterMp3s(BOOKS.phoenix), 3).map(realFile)))
    expect(files.map((f) => f.chapterTitle).slice(0, 3)).toEqual(['CH01 DUDLEY DEMENTED', 'CH02 A PECK OF OWLS', 'CH03 THE ADVANCE GUARD'])

    const { blob: out } = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 64 })
    expectChaptersMatchSources(await bookInfo(out), files)
    // A mono 22 kHz rip stays mono 22 kHz: no upsampling, no fake stereo.
    expect(await audioStream(out)).toMatch(/22050 Hz, mono/)
  })

  it('Chamber of Secrets as one M4A: all of its 20 chapters are kept', async () => {
    const book = await realFile(CHAMBER_M4B)
    const inside = (await bookInfo(book)).chapters
    expect(inside).toHaveLength(20)
    // An M4B is refused by the converter; the same file is taken as an M4A.
    const files = await asDropped([new File([book], 'Chamber.m4a')])
    expect(files[0].ownChapters?.map((c) => c.title)).toEqual(inside.map((c) => c.title))

    // At 192 kbps its AAC is joined as it is, so the whole book takes seconds.
    const { blob: out, copied } = await convertToM4B({ files, metadata: META, coverFile: null, bitrate: 192 })
    expect(copied).toBe(true)
    const result = await bookInfo(out)
    expect(result.chapters.map((c) => c.title)).toEqual(inside.map((c) => c.title))
    result.chapters.forEach((c, i) => expect(Math.abs(c.startSec - inside[i].startSec), c.title).toBeLessThan(0.05))
  })
})
