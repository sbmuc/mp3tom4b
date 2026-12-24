import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeWeights, simulateEncodeMs, trackEncode } from '@/lib/ffmpeg/encodePace'

describe('encodeWeights', () => {
  it('weighs each file by its length', () => {
    // A 27-minute chapter and an 11.5-hour file: the long one is 25× the work.
    const [chapter, book] = encodeWeights([27 * 60, 690 * 60])
    expect(book / chapter).toBeCloseTo(25.6, 1)
  })

  it('counts a file of unknown length as an average one', () => {
    expect(encodeWeights([100, null, 300, 0])).toEqual([100, 200, 300, 200])
    expect(encodeWeights([null, null])).toEqual([1, 1])
  })
})

describe('simulateEncodeMs', () => {
  it('sees the tail coming when one long file is left for one worker', () => {
    // 3 workers, 1 ms per audio second. Short files finish fast, then one
    // worker alone takes the 600 s file: 610 ms, not (total work / 3).
    const ms = simulateEncodeMs({ activeMs: [10, 10, 10], queued: [10, 10, 600], workers: 3, msPerUnit: 1 })
    expect(ms).toBe(610)
    const naive = (10 * 5 + 600) / 3
    expect(ms).toBeGreaterThan(naive * 2.5)
  })

  it('spreads even files over the workers', () => {
    expect(simulateEncodeMs({ activeMs: [10, 10, 10], queued: [5, 5, 5], workers: 3, msPerUnit: 2 })).toBe(20)
  })

  it('uses idle workers for the queue', () => {
    expect(simulateEncodeMs({ activeMs: [30], queued: [10, 10], workers: 3, msPerUnit: 1 })).toBe(30)
    expect(simulateEncodeMs({ activeMs: [], queued: [], workers: 3, msPerUnit: 1 })).toBe(0)
  })
})

describe('trackEncode', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /**
   * Encode chapters of these lengths (seconds) in book order, each worker at
   * 40 times real time, reporting twice a second. Returns what was said about
   * the time left at every report, next to what it turned out to be (seconds).
   */
  function encode(chaptersSec: number[], workers = 3) {
    const startMs = Date.now()
    const pace = trackEncode({ weights: chaptersSec, order: chaptersSec.map((_, i) => i), workers })
    const busy = Array.from({ length: workers }, () => ({ job: pace.next(), doneSec: 0 }))
    const reports: Array<{ atSec: number; fraction: number; said?: number }> = []
    while (busy.some((w) => w.job !== undefined)) {
      vi.advanceTimersByTime(500)
      for (const w of busy) {
        if (w.job === undefined) continue
        w.doneSec += 20
        if (w.doneSec < chaptersSec[w.job]) {
          pace.update(w.job, w.doneSec / chaptersSec[w.job])
        } else {
          pace.finish(w.job)
          w.job = pace.next()
          w.doneSec = 0
        }
      }
      const { fraction, remainingMs } = pace.progress()
      reports.push({ atSec: (Date.now() - startMs) / 1000, fraction, said: remainingMs === undefined ? undefined : remainingMs / 1000 })
    }
    const endSec = reports.at(-1)!.atSec
    return { endSec, reports: reports.map((r) => ({ ...r, left: endSec - r.atSec })) }
  }

  it('is right about the time left from the first seconds on, also with a long last chapter', () => {
    const books = {
      'forty chapters of about 40 minutes': Array.from({ length: 40 }, (_, i) => 1800 + ((i * 7) % 11) * 120),
      'a long last chapter': [...Array.from({ length: 12 }, () => 900), 14_400],
    }
    for (const [name, chapters] of Object.entries(books)) {
      const { endSec, reports } = encode(chapters)
      expect(endSec, name).toBeGreaterThan(300)
      const said = reports.filter((r) => r.said !== undefined)
      expect(said[0].atSec, name).toBeLessThan(5)
      for (const r of said) expect(Math.abs(r.said! - r.left), `${name}, after ${r.atSec} s`).toBeLessThan(endSec * 0.03)
    }
  })

  it('goes from nothing to all of the work, and waits with the time left until it has a pace', () => {
    const { reports } = encode([600, 600, 1200], 1)
    expect(reports[0].fraction).toBeCloseTo(20 / 2400)
    expect(reports[0].said).toBeUndefined()
    expect(reports.every((r, i) => i === 0 || r.fraction >= reports[i - 1].fraction)).toBe(true)
    expect(reports.at(-1)).toMatchObject({ fraction: 1, said: 0 })
  })

  it('never goes back when a job is done a second time (a mono mix that cancelled out)', () => {
    const pace = trackEncode({ weights: [100, 100], order: [0, 1], workers: 1 })
    pace.next()
    vi.advanceTimersByTime(10_000)
    pace.update(0, 0.9)
    const before = pace.progress().fraction
    pace.update(0, 0.05)
    expect(pace.progress().fraction).toBe(before)
    pace.update(0, 0.95)
    expect(pace.progress().fraction).toBeCloseTo(0.475)
  })

  it('leaves the time a job only read up to its own part out of its pace', () => {
    const timeLeft = (restart: boolean) => {
      const pace = trackEncode({ weights: [600, 600], order: [0, 1], workers: 1 })
      pace.next()
      // Twenty seconds of reading, then a tenth of the job in ten seconds.
      for (let sec = 0; sec < 20; sec++) {
        vi.advanceTimersByTime(1000)
        if (restart) pace.restart(0)
      }
      vi.advanceTimersByTime(10_000)
      pace.update(0, 0.1)
      return pace.progress().remainingMs! / 1000
    }
    // 19 more tenths of 10 seconds.
    expect(timeLeft(true)).toBeCloseTo(190, 0)
    expect(timeLeft(false)).toBeGreaterThan(500)
  })

  it('hands out every job once, in the order given', () => {
    const pace = trackEncode({ weights: [1, 5, 3], order: [1, 2, 0], workers: 2 })
    expect([pace.next(), pace.next(), pace.next(), pace.next()]).toEqual([1, 2, 0, undefined])
  })
})
