import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { bookChapters, chaptersInFile, placedChapters, usableChapters, withTitles } from '@/lib/audio/ownChapters'
import type { AudioFile, OwnChapter } from '@/types'

const chapter = (startSec: number, title = `At ${startSec}`) => ({ startSec, title })
const starts = (list: OwnChapter[] | undefined) => list?.map((c) => c.startMs)

describe('usableChapters', () => {
  it('needs two chapters: with one, the file is a chapter like any other', () => {
    expect(usableChapters([])).toBeUndefined()
    expect(usableChapters([chapter(0)])).toBeUndefined()
    expect(starts(usableChapters([chapter(0), chapter(60)], 100_000))).toEqual([0, 60_000])
  })

  it('starts the first one with the file, so nothing before it is left without a chapter', () => {
    expect(usableChapters([chapter(12.5, 'Intro'), chapter(60.25, ' One ')], 100_000)).toEqual([
      { startMs: 0, title: 'Intro' },
      { startMs: 60_250, title: 'One' },
    ])
  })

  it('puts them in order, and leaves out one within a second of the one before', () => {
    // Two levels of marks at the same moment: "Part Two" and its "Chapter 5".
    const list = usableChapters([chapter(300, 'Part Two'), chapter(0, 'One'), chapter(300, 'Chapter 5'), chapter(300.9), chapter(301)])
    expect(list?.map((c) => c.title)).toEqual(['One', 'Part Two', 'At 301'])
  })

  it('leaves out what starts past the end, or at it', () => {
    expect(starts(usableChapters([chapter(0), chapter(50), chapter(99.5, 'End'), chapter(400)], 100_000))).toEqual([0, 50_000])
    expect(usableChapters([chapter(0), chapter(100)], 100_000)).toBeUndefined()
    // Of a file of unknown length, all of them count.
    expect(starts(usableChapters([chapter(0), chapter(400)]))).toEqual([0, 400_000])
  })

  it('keeps a chapter that has no title', () => {
    expect(usableChapters([chapter(0, ''), chapter(10, 'Two')])).toEqual([
      { startMs: 0, title: '' },
      { startMs: 10_000, title: 'Two' },
    ])
  })
})

describe('chaptersInFile', () => {
  const notMp4 = new Blob([new Uint8Array(32)])
  const tags = (o: object) => ({ format: {}, native: {}, ...o }) as never

  it("reads an MP3's, in the order of their start", async () => {
    // A table of contents can list them in another order.
    const found = await chaptersInFile(notMp4, tags({ format: { chapters: [{ title: 'Two ', start: 60 }, { title: 'One', start: 0 }, { title: 'Odd', start: NaN }] } }))
    expect(found).toEqual([chapter(0, 'One'), chapter(60, 'Two')])
  })

  it('reads the CHAPTER tags of an Opus or FLAC file', async () => {
    const vorbis = [
      { id: 'TITLE', value: 'Book' },
      { id: 'CHAPTER001', value: '00:10:02.500' },
      { id: 'CHAPTER001NAME', value: 'Two = 2' },
      { id: 'CHAPTER000', value: '00:00:00.000' },
      { id: 'CHAPTER000NAME', value: 'One' },
    ]
    expect(await chaptersInFile(notMp4, tags({ native: { vorbis } }))).toEqual([chapter(0, 'One'), chapter(602.5, 'Two = 2')])
  })

  it('finds none in a file without tags', async () => {
    expect(await chaptersInFile(notMp4, null)).toEqual([])
    expect(await chaptersInFile(notMp4, tags({}))).toEqual([])
  })

  it('reads the chapter track of an M4A itself, whatever the tag reader found', async () => {
    const m4a = new Blob([new Uint8Array(readFileSync(path.join(__dirname, '../../fixtures/aac-3-chapters.m4b')))])
    const found = await chaptersInFile(m4a, tags({ format: { chapters: [{ title: 'Opening', start: 0 }] } }))
    expect(found.map((c) => c.startSec)).toEqual([0, 1, 2.5])
  })
})

describe("the book's chapters", () => {
  const file = (id: string, own?: string[]): AudioFile => ({
    id,
    file: new File([], `${id}.mp3`),
    chapterTitle: `File ${id}`,
    originalChapterTitle: `File ${id}`,
    duration: 30,
    ownChapters: own?.map((title, k) => ({ startMs: k * 10_000, title })),
  })
  const files = [file('a'), file('b', ['One', '', 'Three']), file('c')]
  const placed = [
    { startMs: 0, lengthMs: 30_020, ownStartsMs: [] },
    { startMs: 30_020, lengthMs: 30_040, ownStartsMs: [30_020, 40_020, 50_040] },
    { startMs: 60_060, lengthMs: 30_020, ownStartsMs: [] },
  ]

  it('are the files, and the chapters inside them when those are kept', () => {
    expect(bookChapters(files, 'keep').map((c) => [c.id, c.file, c.startMs, c.title])).toEqual([
      ['a', 0, 0, 'File a'],
      ['b#0', 1, 0, 'One'],
      ['b#1', 1, 10_000, ''],
      ['b#2', 1, 20_000, 'Three'],
      ['c', 2, 0, 'File c'],
    ])
    expect(bookChapters(files, 'perFile').map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })

  it('go where their audio went, and a blank title becomes its number in the book', () => {
    expect(placedChapters(files, 'keep', placed)).toEqual([
      { title: 'File a', startMs: 0 },
      { title: 'One', startMs: 30_020 },
      { title: 'Chapter 3', startMs: 40_020 },
      { title: 'Three', startMs: 50_040 },
      { title: 'File c', startMs: 60_060 },
    ])
    expect(placedChapters(files, 'perFile', placed).map((c) => c.startMs)).toEqual([0, 30_020, 60_060])
  })

  it('leave out what came after the damage in a file that could be read only in part', () => {
    // 15 of its 30 seconds were decoded, so "Three" would start in file c.
    const damaged = [placed[0], { startMs: 30_020, lengthMs: 15_000, ownStartsMs: [30_020, 40_020, 45_020] }, { ...placed[2], startMs: 45_020 }]
    expect(placedChapters(files, 'keep', damaged)).toEqual([
      { title: 'File a', startMs: 0 },
      { title: 'One', startMs: 30_020 },
      { title: 'Chapter 3', startMs: 40_020 },
      { title: 'File c', startMs: 45_020 },
    ])
  })

  it('take new titles by their ids, and nothing else changes', () => {
    const [a, b] = files
    expect(withTitles(a, { 'b#0': 'New' })).toBe(a)
    expect(withTitles(b, { 'b#0': 'One' })).toBe(b)
    const renamed = withTitles(b, { b: 'The file', 'b#1': 'Two', 'b#2': '' })
    expect(renamed.chapterTitle).toBe('The file')
    expect(renamed.ownChapters?.map((c) => c.title)).toEqual(['One', 'Two', ''])
    expect(renamed.ownChapters?.map((c) => c.startMs)).toEqual([0, 10_000, 20_000])
    expect(renamed.ownChapters?.[0]).toBe(b.ownChapters?.[0])
  })
})
