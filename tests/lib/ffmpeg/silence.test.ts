import { describe, expect, it } from 'vitest'
import {
  chaptersAtPauses,
  describeSilenceResult,
  elapsedMsFromLog,
  parseSilences,
  silenceDefaults,
  type Silence,
} from '@/lib/ffmpeg/silence'

describe('parseSilences', () => {
  it('pairs silence_start with the following silence_end', () => {
    const out = parseSilences([
      '[silencedetect @ 0x1] silence_start: 60.5',
      '[silencedetect @ 0x1] silence_end: 62.0 | silence_duration: 1.5',
      '[silencedetect @ 0x1] silence_start: 130.25',
      '[silencedetect @ 0x1] silence_end: 131.75 | silence_duration: 1.5',
    ])
    expect(out).toEqual([
      { startMs: 60500, endMs: 62000 },
      { startMs: 130250, endMs: 131750 },
    ])
  })

  it('ignores a trailing start with no matching end', () => {
    const out = parseSilences([
      '[silencedetect] silence_start: 10.0',
      '[silencedetect] silence_end: 11.0 | silence_duration: 1.0',
      '[silencedetect] silence_start: 500.0',
    ])
    expect(out).toEqual([{ startMs: 10000, endMs: 11000 }])
  })

  it('returns nothing when there are no silence lines', () => {
    expect(parseSilences(['frame=  100 fps=50', 'time=00:01:00.00'])).toEqual([])
  })
})

const MIN = 60_000
/** A pause of `sec` seconds around `at` (seconds). */
const pause = (at: number, sec: number): Silence => ({ startMs: (at - sec / 2) * 1000, endMs: (at + sec / 2) * 1000 })
const startsSec = (pauses: Silence[], durationSec: number, settings: Parameters<typeof chaptersAtPauses>[2]) =>
  chaptersAtPauses(pauses, durationSec * 1000, settings).starts.map((ms) => ms / 1000)

describe('chaptersAtPauses: every pause that is long enough', () => {
  it('starts at 0 and at the middle of each pause', () => {
    const found = chaptersAtPauses([pause(61, 2), pause(131, 2.5)], 200_000, { minGapMs: 1500, minChapterMs: 30_000 })
    expect(found).toEqual({ starts: [0, 61_000, 131_000], pauses: 2, shortestMs: 2000 })
  })

  it('takes the longest of the pauses that are too close together, not the first', () => {
    // The chapter starts at 10:00; a shorter pause a minute before it used to win.
    const pauses = [pause(540, 1.6), pause(600, 4), pause(640, 1.8)]
    expect(startsSec(pauses, 1200, { minGapMs: 1500, minChapterMs: 5 * MIN })).toEqual([0, 600])
    expect(startsSec(pauses, 1200, { minGapMs: 1500, minChapterMs: 0.5 * MIN })).toEqual([0, 540, 600, 640])
  })

  it('leaves no chapter shorter than asked at either end of the file', () => {
    const pauses = [pause(100, 3), pause(600, 2), pause(1150, 3)]
    expect(startsSec(pauses, 1200, { minGapMs: 1500, minChapterMs: 2 * MIN })).toEqual([0, 600])
  })

  it('leaves out shorter pauses, and those outside the file', () => {
    const pauses = [pause(100, 1.4), pause(200, 1.5), pause(300, 9)]
    expect(chaptersAtPauses(pauses, 300_000, { minGapMs: 1500, minChapterMs: 1000 })).toEqual({
      starts: [0, 200_000], pauses: 1, shortestMs: 1500,
    })
  })

  it('takes the first of equally long pauses', () => {
    expect(startsSec([pause(400, 2), pause(420, 2)], 1200, { minGapMs: 1500, minChapterMs: MIN })).toEqual([0, 400])
  })

  it('puts a start on a whole second inside its pause', () => {
    // 100.2 to 101.7: cut off to a second, its middle would come before the pause.
    expect(startsSec([{ startMs: 100_200, endMs: 101_700 }], 600, { minGapMs: 1500, minChapterMs: 1000 })).toEqual([0, 101])
  })

  it('never puts two chapters in the same second', () => {
    const pauses = Array.from({ length: 50 }, (_, i) => pause(10 + i * 0.7, 0.5))
    const starts = startsSec(pauses, 60, { minGapMs: 200, minChapterMs: 100 })
    expect(starts.length).toBeGreaterThan(10)
    expect(new Set(starts).size).toBe(starts.length)
  })
})

describe('chaptersAtPauses: a number of chapters', () => {
  const pauses = [pause(600, 2), pause(1200, 5), pause(1290, 4.5), pause(2400, 3), pause(3000, 0.4)]

  it('uses the longest pauses, in the order of the file', () => {
    expect(chaptersAtPauses(pauses, 3_600_000, { count: 3 })).toEqual({ starts: [0, 1_200_000, 2_400_000], pauses: 4, shortestMs: 3000 })
    expect(startsSec(pauses, 3600, { count: 2 })).toEqual([0, 1200])
  })

  it('skips a long pause right next to a longer one', () => {
    // 1290 s is 90 s after 1200 s: closer than 2 minutes, however many are asked for.
    expect(startsSec(pauses, 3600, { count: 4 })).toEqual([0, 600, 1200, 2400])
    expect(startsSec(pauses, 3600, { count: 5 })).toEqual([0, 600, 1200, 2400])
  })

  it('lets chapters be shorter when many are asked for in a short file', () => {
    // 12 chapters in 12 minutes are a minute each: 15 s apart will do.
    const short = Array.from({ length: 11 }, (_, i) => pause((i + 1) * 60, 1))
    expect(startsSec(short, 720, { count: 12 })).toHaveLength(12)
  })

  it('finds nothing in a file without pauses', () => {
    expect(chaptersAtPauses([], 3_600_000, { count: 10 })).toEqual({ starts: [0], pauses: 0, shortestMs: null })
  })
})

describe('silenceDefaults', () => {
  it('asks for longer pauses and chapters from an hour up', () => {
    expect(silenceDefaults(59 * MIN)).toEqual({ minGapSec: 1.5, minChapterMin: 1 })
    expect(silenceDefaults(60 * MIN)).toEqual({ minGapSec: 3, minChapterMin: 5 })
  })
})

describe('describeSilenceResult', () => {
  const byLength = { minGapMs: 1500, minChapterMs: MIN }
  const starts = (n: number) => Array.from({ length: n }, (_, i) => i * MIN)
  const say = (chapters: number, pauses: number, settings: Parameters<typeof describeSilenceResult>[1], shortestMs = 4230) =>
    describeSilenceResult({ starts: starts(chapters), pauses, shortestMs }, settings)

  it('says when no pause was long enough', () => {
    expect(say(1, 0, byLength)).toBe('No pauses of 1.5 s or longer found. Try a shorter pause.')
    expect(say(1, 0, { count: 12 })).toBe(
      'No pauses of 0.5 s or longer found, so there is nothing to go by. Split evenly, or paste a list with the times.',
    )
  })

  it('says when no pause could be used', () => {
    expect(say(1, 2, byLength)).toBe(
      'Found 2 pauses of 1.5 s or longer, but none at least 1 min from the start and the end of the file. Lower the shortest chapter and detect again.',
    )
    expect(say(1, 1, { count: 12 })).toBe('Found 1 pause, but none far enough from the start and the end of the file.')
  })

  it('counts the chapters made and the pauses left out', () => {
    expect(say(3, 3, { ...byLength, minChapterMs: 30_000 })).toBe(
      'Found 3 pauses of 1.5 s or longer and made 3 chapters. 1 pause was left out: less than 30 s from a longer one, or from the start or end of the file.',
    )
    expect(say(2, 1, byLength)).toBe('Found 1 pause of 1.5 s or longer and made 2 chapters.')
  })

  it('says which pauses a number of chapters came from, or why there are fewer', () => {
    expect(say(37, 900, { count: 37 })).toBe(
      'Made 37 chapters at the 36 longest pauses (4.2 s or longer). A long pause inside a chapter can be among them, so listen where each one starts.',
    )
    expect(say(2, 900, { count: 2 })).toContain('Made 2 chapters at the longest pause (4.2 s).')
    expect(say(12, 15, { count: 37 })).toBe(
      'Only 11 pauses are long enough and far enough apart, so this makes 12 chapters, not 37.',
    )
  })
})

describe('elapsedMsFromLog', () => {
  it('reads how far ffmpeg is', () => {
    expect(elapsedMsFromLog('size=N/A time=01:02:03.45 bitrate=N/A speed= 500x')).toBe(3_723_450)
    expect(elapsedMsFromLog('size=N/A time=N/A bitrate=N/A')).toBeNull()
  })
})
