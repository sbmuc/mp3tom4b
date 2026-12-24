import { MIN_MEASURED_MS } from '@/lib/format/eta'

/**
 * How far an encode is and how long the rest takes, for the tools that share
 * their files, pieces or chapters between a few workers.
 */

/**
 * How much each file (or chapter) counts towards the progress: its length, so
 * the bar (and the time left projected from it) moves with the audio done. A
 * 27-minute chapter and an 11-hour file used to count the same, which made
 * the estimate jump between minutes and an hour. A file of unknown length
 * counts as an average one. Pure + testable.
 */
export function encodeWeights(durationsSec: Array<number | null>): number[] {
  const known = durationsSec.filter((d): d is number => d != null && d > 0)
  const average = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : 1
  return durationsSec.map((d) => (d != null && d > 0 ? d : average))
}

/**
 * Time left to encode: the jobs still being encoded and the queue played out
 * over the workers, each job going to whichever worker frees up first, at the
 * pace measured so far (ms per unit of work, per worker). Unlike a straight
 * projection it sees the tail coming: when one long file is left, the other
 * workers sit idle and the end takes longer. Pure + testable.
 */
export function simulateEncodeMs(o: {
  /** Time still needed by each job in progress (ms), one per busy worker. */
  activeMs: number[]
  /** How much work each job not started yet is, in queue order. */
  queued: number[]
  workers: number
  msPerUnit: number
}): number {
  const freeAt = [...o.activeMs]
  while (freeAt.length < o.workers) freeAt.push(0)
  for (const work of o.queued) {
    let next = 0
    for (let w = 1; w < freeAt.length; w++) if (freeAt[w] < freeAt[next]) next = w
    freeAt[next] += work * o.msPerUnit
  }
  return Math.max(0, ...freeAt)
}

export interface EncodeProgress {
  /** Share of all the work done (0–1). */
  fraction: number
  /** Time left (ms); undefined until there is enough to go on. */
  remainingMs?: number
}

/**
 * Hands out an encode's jobs to its workers, in `order`, and tells how far the
 * whole is. `weights`: how much audio each job is.
 */
export function trackEncode({ weights, order, workers }: { weights: number[]; order: number[]; workers: number }) {
  const queue = [...order]
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1
  const shares = weights.map(() => 0)
  // When each job was picked up and finished, for the pace per worker.
  const startedAt = weights.map((): number | null => null)
  const finishedAt = weights.map((): number | null => null)

  function remainingMs(): number | undefined {
    const now = Date.now()
    let busyMs = 0
    let done = 0
    startedAt.forEach((start, i) => {
      if (start == null) return
      busyMs += (finishedAt[i] ?? now) - start
      done += shares[i] * weights[i]
    })
    if (busyMs < MIN_MEASURED_MS || done <= 0) return undefined
    const msPerUnit = busyMs / done
    // A job in progress goes at its own pace once it has shown one: files
    // differ a lot (22 kHz mono made into 44.1 kHz stereo took twice as long
    // per second of audio as a 44.1 kHz stereo file), so the common pace is
    // only for jobs not started yet.
    const activeMs: number[] = []
    startedAt.forEach((start, i) => {
      if (start == null || finishedAt[i] != null) return
      const elapsed = now - start
      const ownPace = shares[i] >= 0.02 && elapsed >= MIN_MEASURED_MS ? elapsed / (shares[i] * weights[i]) : msPerUnit
      activeMs.push((1 - shares[i]) * weights[i] * ownPace)
    })
    return simulateEncodeMs({ activeMs, queued: queue.map((i) => weights[i]), workers, msPerUnit })
  }

  return {
    /** The next job to do, or undefined when none is left. */
    next(): number | undefined {
      const job = queue.shift()
      if (job !== undefined) startedAt[job] = Date.now()
      return job
    },
    /**
     * How much of a job is done (0–1). Never less than before: a mono job that
     * has to be done again (see mono.ts) took the bar back to the start of it.
     */
    update(job: number, share: number): void {
      shares[job] = Math.max(shares[job], share)
    },
    /**
     * Measure the job's pace from now: so far it only read up to its own part of
     * a long file. That takes seconds, and counted as very slow encoding it made
     * the time left far too long.
     */
    restart(job: number): void {
      startedAt[job] = Date.now()
    },
    finish(job: number): void {
      shares[job] = 1
      finishedAt[job] = Date.now()
    },
    progress(): EncodeProgress {
      const fraction = shares.reduce((sum, share, i) => sum + share * weights[i], 0) / totalWeight
      return { fraction, remainingMs: remainingMs() }
    },
  }
}
