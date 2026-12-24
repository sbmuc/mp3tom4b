import { describe, expect, it } from 'vitest'
import {
  applyTitles,
  chapterRow,
  checkRows,
  formatChapterList,
  formatListTime,
  parseChapterList,
  parseTimecode,
  rowStartMs,
  timedRows,
} from '@/lib/audio/chapterList'

describe('parseChapterList: lists with times', () => {
  it('reads a time in front of each title, in the ways lists write it', () => {
    const list = parseChapterList(
      [
        '0:00:00 Opening Credits',
        '[0:00:32] Chapter 1',
        '(12:05) - Chapter 2',
        '1:02:03.5 Chapter 3',
        '01:30:00,250\tChapter 4',
      ].join('\n'),
    )
    expect(list).toEqual({
      kind: 'timed',
      skipped: 0,
      chapters: [
        { startMs: 0, title: 'Opening Credits' },
        { startMs: 32_000, title: 'Chapter 1' },
        { startMs: 725_000, title: 'Chapter 2' },
        { startMs: 3_723_500, title: 'Chapter 3' },
        { startMs: 5_400_250, title: 'Chapter 4' },
      ],
    })
  })

  it('reads a time after each title, as tables of contents and YouTube descriptions have it', () => {
    const list = parseChapterList('Intro 0:00\nThe Road - 4:31\nHome Again ....... 1:02:03\nThe End (1:30:00)')
    expect(list).toMatchObject({
      kind: 'timed',
      chapters: [
        { startMs: 0, title: 'Intro' },
        { startMs: 271_000, title: 'The Road' },
        { startMs: 3_723_000, title: 'Home Again' },
        { startMs: 5_400_000, title: 'The End' },
      ],
    })
  })

  it('reads times with more decimals than milliseconds, as ffmpeg writes them', () => {
    expect(parseChapterList('0:00:00.000000 Intro\n0:16:41.250999 Chapter 1')).toEqual({
      kind: 'timed',
      skipped: 0,
      chapters: [
        { startMs: 0, title: 'Intro' },
        { startMs: 1_001_250, title: 'Chapter 1' },
      ],
    })
  })

  it("reads m4b-tool's chapters.txt", () => {
    const list = parseChapterList('00:00:00.000 Prologue\n00:10:12.345 Chapter 1\n')
    expect(list).toEqual({
      kind: 'timed',
      skipped: 0,
      chapters: [
        { startMs: 0, title: 'Prologue' },
        { startMs: 612_345, title: 'Chapter 1' },
      ],
    })
  })

  it('reads the Nero / OGM format', () => {
    const list = parseChapterList(
      'CHAPTER01=00:00:00.000\nCHAPTER01NAME=Intro\nCHAPTER02=00:05:00.000\nCHAPTER02NAME=Chapter One\nCHAPTER03=00:09:30.500',
    )
    expect(list).toEqual({
      kind: 'timed',
      skipped: 0,
      chapters: [
        { startMs: 0, title: 'Intro' },
        { startMs: 300_000, title: 'Chapter One' },
        { startMs: 570_500, title: '' },
      ],
    })
  })

  it('skips the lines without a time and counts them', () => {
    const list = parseChapterList('Chapters:\n0:00 Intro\n3:10 Part one\n\n9:59 Part two\nThanks for listening!')
    expect(list).toMatchObject({ kind: 'timed', skipped: 2 })
    if (list.kind === 'timed') expect(list.chapters.map((c) => c.title)).toEqual(['Intro', 'Part one', 'Part two'])
  })

  it('sorts the chapters by time and keeps bullets and quotes out of the titles', () => {
    const list = parseChapterList('- 10:00 "Second"\n* 0:00 First\n• 20:00 – Third')
    expect(list).toMatchObject({
      kind: 'timed',
      chapters: [
        { startMs: 0, title: 'First' },
        { startMs: 600_000, title: 'Second' },
        { startMs: 1_200_000, title: 'Third' },
      ],
    })
  })

  it('gives a line with only a time an empty title', () => {
    expect(parseChapterList('0:00\n5:00')).toEqual({
      kind: 'timed',
      skipped: 0,
      chapters: [
        { startMs: 0, title: '' },
        { startMs: 300_000, title: '' },
      ],
    })
  })
})

describe('parseChapterList: titles only', () => {
  it('takes one title per line', () => {
    expect(parseChapterList('Prologue\n\nThe Shadow of the Past\n  Three is Company  \n')).toEqual({
      kind: 'titles',
      titles: ['Prologue', 'The Shadow of the Past', 'Three is Company'],
    })
  })

  it("drops a table of contents' dot leaders and page numbers", () => {
    expect(parseChapterList('Chapter One ........ 1\nChapter Two …… 23')).toEqual({
      kind: 'titles',
      titles: ['Chapter One', 'Chapter Two'],
    })
  })

  it('keeps numbers that are part of a title, and titles that merely contain a time', () => {
    expect(parseChapterList('1984\n12 Angry Men\nThe 4:50 from Paddington\nMurder on the Links')).toEqual({
      kind: 'titles',
      titles: ['1984', '12 Angry Men', 'The 4:50 from Paddington', 'Murder on the Links'],
    })
  })

  it('is empty for blank text', () => {
    expect(parseChapterList('  \n\n ')).toEqual({ kind: 'empty' })
  })
})

describe('formatChapterList', () => {
  it('writes a time and a title per line when every start is known', () => {
    const text = formatChapterList([
      { startMs: 0, title: 'Intro' },
      { startMs: 3_723_500, title: ' Chapter 1 ' },
    ])
    expect(text).toBe('0:00:00 Intro\n1:02:03.500 Chapter 1')
  })

  it('writes only the titles when a start is unknown', () => {
    expect(formatChapterList([{ startMs: 0, title: 'A' }, { startMs: null, title: 'B' }])).toBe('A\nB')
  })

  it('reads back as the same list', () => {
    const chapters = [
      { startMs: 0, title: 'Opening Credits' },
      { startMs: 61_250, title: 'Chapter 1: A Long-expected Party' },
      { startMs: 4_000_000, title: '12 Angry Men' },
    ]
    expect(parseChapterList(formatChapterList(chapters))).toEqual({ kind: 'timed', skipped: 0, chapters })
  })

  it('formats times with milliseconds only when there are some', () => {
    expect(formatListTime(0)).toBe('0:00:00')
    expect(formatListTime(36_000_000 + 5)).toBe('10:00:00.005')
  })
})

describe('applyTitles', () => {
  it('puts the pasted titles over the chapters in order', () => {
    expect(applyTitles(['Track 1', 'Track 2', 'Track 3'], ['One', 'Two', 'Three'])).toEqual({
      titles: ['One', 'Two', 'Three'],
      leftOver: 0,
      kept: 0,
    })
  })

  it('says how many titles were left over, or how many chapters kept their own', () => {
    expect(applyTitles(['a', 'b'], ['A', 'B', 'C', 'D'])).toEqual({ titles: ['A', 'B'], leftOver: 2, kept: 0 })
    expect(applyTitles(['a', 'b', 'c'], ['A'])).toEqual({ titles: ['A', 'b', 'c'], leftOver: 0, kept: 2 })
  })
})

describe('parseTimecode', () => {
  it('reads H:MM:SS, MM:SS and plain seconds, with decimals', () => {
    expect(parseTimecode('1:02:03')).toBe(3_723_000)
    expect(parseTimecode(' 75:30 ')).toBe(4_530_000)
    expect(parseTimecode('90')).toBe(90_000)
    expect(parseTimecode('0:00:05.25')).toBe(5_250)
  })

  it('is null for anything else', () => {
    for (const typed of ['', 'abc', '1:', ':30', '1:2:3:4', '-5', '1:-5', '1,5']) expect(parseTimecode(typed)).toBeNull()
  })
})

describe('rows with an exact start', () => {
  const row = chapterRow({ startMs: 61_999, title: 'The Road' }, 120_000)

  it('shows whole seconds and starts at the exact time', () => {
    expect(row).toEqual({ timeStr: '0:01:01', title: 'The Road', exactMs: 61_999 })
    expect(rowStartMs(row)).toBe(61_999)
    expect(rowStartMs({ ...row, title: 'Renamed' })).toBe(61_999)
  })

  it('starts where a new time says, and at the exact time again when the old one is typed back', () => {
    expect(rowStartMs({ ...row, timeStr: '0:01:02' })).toBe(62_000)
    expect(rowStartMs({ ...row, timeStr: '0:01:0' })).toBe(60_000)
    expect(rowStartMs({ ...row, timeStr: '' })).toBeNull()
    expect(rowStartMs({ ...row, timeStr: ' 0:01:01 ' })).toBe(61_999)
    // Written in another way, it is a new time: this is how to get the whole second.
    expect(rowStartMs({ ...row, timeStr: '0:01:01.0' })).toBe(61_000)
  })

  it('rounds to the millisecond, and never starts before the audio', () => {
    expect(chapterRow({ startMs: 5_999.7, title: '' }, 0)).toMatchObject({ timeStr: '0:00:06', exactMs: 6_000 })
    expect(chapterRow({ startMs: -23, title: '' }, 0)).toMatchObject({ timeStr: '0:00:00', exactMs: 0 })
  })

  it('gives a mark right at the end, or just past it, the last millisecond, so the book can still be saved', () => {
    const book = (durationMs: number, endMark: number) =>
      checkRows([0, endMark].map((startMs) => chapterRow({ startMs, title: '' }, durationMs)), durationMs)
    expect(book(100_400, 100_400)).toEqual({ starts: [0, 100_399], problems: [null, null] })
    expect(book(100_400, 100_700)).toEqual({ starts: [0, 100_399], problems: [null, null] })
    expect(book(100_000, 100_000)).toEqual({ starts: [0, 99_999], problems: [null, null] })
    // One that is really past the end is for the user to change.
    expect(book(100_000, 101_000)).toEqual({ starts: [0, 101_000], problems: [null, 'past-end'] })
  })
})

describe('checkRows', () => {
  const own = (startMs: number) => chapterRow({ startMs, title: '' }, 0)
  const typed = (timeStr: string) => ({ timeStr, title: '' })

  it("finds nothing wrong with a book's own marks, also two within one second", () => {
    expect(checkRows([own(0), own(5_100), own(5_900), own(5_990)], 60_000)).toEqual({
      starts: [0, 5_100, 5_900, 5_990],
      problems: [null, null, null, null],
    })
  })

  it('counts a first mark a fraction of a second in as the start, and only the first', () => {
    expect(checkRows([own(23), own(700), own(9_000)], 60_000)).toEqual({ starts: [0, 700, 9_000], problems: [null, null, null] })
    // The first one removed: the next one is shown as 0:00:00 too.
    expect(checkRows([own(700), own(9_000)], 60_000).starts).toEqual([0, 9_000])
    // One that starts later, or was typed, stays as it is: the page asks for 0:00:00.
    expect(checkRows([own(1_200)], 60_000).starts).toEqual([1_200])
    expect(checkRows([typed('0.5')], 60_000).starts).toEqual([500])
  })

  it('says what is wrong with a time', () => {
    const { starts, problems } = checkRows([own(0), typed('soon'), typed('0:01:00'), typed('0:00:59.9'), typed('')], 60_000)
    expect(problems).toEqual([null, 'not-a-time', 'past-end', null, 'not-a-time'])
    expect(starts).toEqual([0, null, 60_000, 59_900, null])
  })

  it('calls a typed time taken when another row shows it, though that one starts a little later', () => {
    expect(checkRows([own(0), own(5_100), typed('0:00:05')], 0).problems).toEqual([null, null, 'taken'])
    // Whichever comes first in the list, the typed one is the one to change.
    expect(checkRows([own(0), typed('5'), own(5_100)], 0).problems).toEqual([null, 'taken', null])
    expect(checkRows([own(0), typed('0:00:05'), typed('0:00:05')], 0).problems).toEqual([null, null, 'taken'])
    expect(checkRows([own(23), typed('0:00:00')], 0).problems).toEqual([null, 'taken'])
  })

  it("lets a book's own marks be at the same moment: a part's heading and its first chapter", () => {
    expect(checkRows([own(0), own(5_100), own(5_100)], 60_000)).toEqual({ starts: [0, 5_100, 5_100], problems: [null, null, null] })
    expect(checkRows([own(0), own(0), own(9_000)], 60_000)).toEqual({ starts: [0, 0, 9_000], problems: [null, null, null] })
  })

  it('takes a typed time with decimals as meant, next to one in the same second', () => {
    expect(checkRows([own(0), own(5_100), typed('0:00:05.5'), typed('0:00:05.6')], 0).problems).toEqual([null, null, null, null])
  })

  it('has nothing to say about an empty list', () => {
    expect(checkRows([], 60_000)).toEqual({ starts: [], problems: [] })
  })
})

describe('timedRows', () => {
  it('starts at zero, keeps the exact starts and names blank chapters', () => {
    const { rows, leftOut } = timedRows(
      [
        { startMs: 1_500, title: 'Intro' },
        { startMs: 61_999, title: '' },
      ],
      120_000,
    )
    expect(rows).toEqual([
      { timeStr: '0:00:00', title: 'Intro', exactMs: 0 },
      { timeStr: '0:01:01', title: 'Chapter 2', exactMs: 61_999 },
    ])
    expect(leftOut).toBe(0)
  })

  it('leaves out chapters past the end, or at the same moment as the one before', () => {
    const { rows, leftOut } = timedRows(
      [
        { startMs: 0, title: 'A' },
        { startMs: 10_100, title: 'B' },
        { startMs: 10_100, title: 'B again' },
        { startMs: 200_000, title: 'Past the end' },
      ],
      100_000,
    )
    expect(rows.map((r) => r.title)).toEqual(['A', 'B'])
    expect(leftOut).toBe(2)
  })

  it('keeps two chapters in one second, each at its own start', () => {
    const { rows, leftOut } = timedRows(
      [
        { startMs: 0, title: 'A' },
        { startMs: 10_100, title: 'Part Two' },
        { startMs: 10_900, title: 'Chapter 1' },
      ],
      100_000,
    )
    expect(leftOut).toBe(0)
    expect(checkRows(rows, 100_000)).toEqual({ starts: [0, 10_100, 10_900], problems: [null, null, null] })
  })

  it('gives the same chapters when a copied list is pasted back', () => {
    const marks = [0, 16_253, 33_747, 3_600_037].map((startMs, i) => ({ startMs, title: `Part ${i + 1}` }))
    const { starts } = checkRows(timedRows(marks, 4_000_000).rows, 4_000_000)
    const pasted = parseChapterList(formatChapterList(marks.map((m, i) => ({ title: m.title, startMs: starts[i] }))))
    expect(pasted).toEqual({ kind: 'timed', skipped: 0, chapters: marks })
  })
})
