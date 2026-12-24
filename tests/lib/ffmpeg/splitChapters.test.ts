import { describe, expect, it } from 'vitest'
import { chaptersWithAudio, parseChapters } from '@/lib/ffmpeg/splitChapters'

const MS_DUMP = `;FFMETADATA1
title=My Book
artist=Some Author

[CHAPTER]
TIMEBASE=1/1000
START=0
END=1800000
title=Introduction

[CHAPTER]
TIMEBASE=1/1000
START=1800000
END=3600000
title=Chapter One
`

describe('parseChapters', () => {
  it('parses contiguous chapters with millisecond timebase', () => {
    const chapters = parseChapters(MS_DUMP)
    expect(chapters).toEqual([
      { title: 'Introduction', startMs: 0, endMs: 1800000 },
      { title: 'Chapter One', startMs: 1800000, endMs: 3600000 },
    ])
  })

  it('converts a nanosecond timebase to milliseconds', () => {
    const chapters = parseChapters(`;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000000000
START=0
END=1500000000
title=Nano
`)
    expect(chapters).toEqual([{ title: 'Nano', startMs: 0, endMs: 1500 }])
  })

  it('unescapes ffmetadata-reserved characters in titles', () => {
    const chapters = parseChapters(`;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=1000
title=A \\= B\\; \\#1
`)
    expect(chapters[0].title).toBe('A = B; #1')
  })

  it('returns an empty array when there are no chapters', () => {
    expect(parseChapters(';FFMETADATA1\ntitle=No Chapters Here\n')).toEqual([])
    expect(parseChapters('')).toEqual([])
  })

  it('tolerates a missing title', () => {
    const chapters = parseChapters(`;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=500
`)
    expect(chapters).toEqual([{ title: '', startMs: 0, endMs: 500 }])
  })
})

describe('chaptersWithAudio', () => {
  const ch = (title: string, startMs: number, endMs: number) => ({ title, startMs, endMs })

  it('leaves out a chapter that the next one starts at the same moment as: its file would have no sound', () => {
    // A part's heading and its first chapter, as our own editor and others write them.
    const book = [ch('Part One', 0, 0), ch('Chapter 1', 0, 60_000), ch('Part Two', 60_000, 60_000), ch('Chapter 2', 60_000, 90_000)]
    expect(chaptersWithAudio(book).map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2'])
  })

  it('goes by the starts: some books give the heading the same end as its chapter', () => {
    const book = [ch('Part One', 0, 60_000), ch('Chapter 1', 0, 60_000), ch('Chapter 2', 60_000, 90_000)]
    expect(chaptersWithAudio(book).map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2'])
  })

  it('leaves every other book as it is, also one whose last chapter has no length', () => {
    const book = [ch('A', 0, 60_000), ch('B', 60_000, 60_400), ch('C', 60_400, 90_000), ch('End', 90_000, 90_000)]
    expect(chaptersWithAudio(book)).toEqual(book)
    expect(chaptersWithAudio([])).toEqual([])
  })
})
