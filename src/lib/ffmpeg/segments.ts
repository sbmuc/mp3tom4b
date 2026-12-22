'use client'

import { createWorkerFFmpeg, releaseWorkerFFmpeg } from './client'
import { mountBlobs, takeBytes, unmount } from './files'
import { runEncode } from './mono'
import { decodedAudioSeconds } from './mp4Duration'

const SOURCE_DIR = '/mnt_segment'

/** How many segments to encode in parallel — scales with CPU, capped at 3. */
export function encodeConcurrency(count: number): number {
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency ?? 4) : 4
  return Math.min(3, count, Math.max(1, Math.floor(cores / 2)))
}

/**
 * Re-encode split segments across a pool of worker instances. Each worker
 * mounts its segment (never copied in), encodes it, and hands the result back
 * as a Blob. Returns the encoded parts and each part's decoded length in
 * seconds (null if unreadable). `onProgress` gets the share of the work done
 * (0..1) and how many segments are done. Segments are stream-copied pieces
 * of one file, so each weighs by its size: a 50-minute chapter moves the bar
 * five times as far as a 10-minute one, and the bar keeps pace with the clock.
 */
export async function encodeSegmentsInWorkers(
  segments: Blob[],
  o: {
    ext: string
    /** `mix`: the filter that makes one channel of the source's, when `mono`. */
    args: (input: string, output: string, mix?: string) => string[]
    mono: boolean
    onProgress: (doneFraction: number, completed: number) => void
  },
): Promise<{ parts: Blob[]; decodedSec: Array<number | null> }> {
  const count = segments.length
  const parts = new Array<Blob>(count)
  const decodedSec = new Array<number | null>(count).fill(null)
  const perSeg = new Array<number>(count).fill(0)
  let completed = 0
  // Once a segment fails the run is over: the other workers take no new
  // segment and report nothing more. Their last report used to come after the
  // failure (the page stops them, and a stopped run still "finished"), and put
  // the bar back over the error: the page sat on "2 of 2 done, 90%" for good.
  let failed = false
  const totalSize = segments.reduce((sum, seg) => sum + seg.size, 0) || 1
  const report = () => {
    if (!failed) o.onProgress(perSeg.reduce((sum, p, i) => sum + p * segments[i].size, 0) / totalSize, completed)
  }

  const queue = Array.from({ length: count }, (_, i) => i)

  async function runWorker() {
    let worker: Awaited<ReturnType<typeof createWorkerFFmpeg>>
    try {
      worker = await createWorkerFFmpeg()
    } catch (err) {
      failed = true
      throw err
    }
    try {
      while (!failed) {
        const idx = queue.shift()
        if (idx === undefined) break

        const input = `in_${idx}.${o.ext}`
        const output = `out_${idx}.m4a`
        const onProg = ({ progress }: { progress: number }) => {
          perSeg[idx] = Math.max(0, Math.min(1, progress))
          report()
        }
        worker.on('progress', onProg)
        try {
          await mountBlobs(worker, SOURCE_DIR, [{ name: input, data: segments[idx] }])
          try {
            await runEncode(worker, (mix) => o.args(`${SOURCE_DIR}/${input}`, output, mix), o.mono)
          } finally {
            await unmount(worker, SOURCE_DIR)
          }
          const bytes = await takeBytes(worker, output)
          decodedSec[idx] = decodedAudioSeconds(bytes)
          parts[idx] = new Blob([bytes], { type: 'audio/mp4' })
        } catch (err) {
          failed = true
          throw err
        } finally {
          worker.off('progress', onProg)
          perSeg[idx] = 1
          completed++
          report()
        }
      }
    } finally {
      releaseWorkerFFmpeg(worker)
    }
  }

  await Promise.all(Array.from({ length: encodeConcurrency(count) }, () => runWorker()))
  return { parts, decodedSec }
}
