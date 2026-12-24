'use client'

import type { FFmpeg } from '@ffmpeg/ffmpeg'
import type { Bitrate } from '@/types'
import { createWorkerFFmpeg, releaseWorkerFFmpeg } from './client'
import { ANY_AUDIO_SEGMENT_EXT, buildTimedConcatList, copySegmentExtension, parseSegmentList } from './concatPlan'
import { trackEncode, type EncodeProgress } from './encodePace'
import { mountBlobs, ownedBytes, takeBlob, takeBytes, unmount } from './files'
import { runEncode } from './mono'
import { decodedAudioSeconds } from './mp4Duration'
import { FFmpegExitError, runFFmpeg, watchProgress } from './run'

/**
 * How the compressor and Add chapters encode one long file: split into pieces
 * without decoding it, the pieces encoded by a few workers at the same time,
 * and joined again by the caller.
 */

const SPLIT_LIST_PATH = 'split_list.csv'
const splitPath = (i: number, ext: string) => `split_${String(i).padStart(3, '0')}.${ext}`
const SOURCE_DIR = '/mnt_segment'

/**
 * No cut within a second of the one before, or of the end. Two chapter marks
 * can be a few milliseconds apart, or one can sit right at the end, and a piece
 * needs sound in it and room for the next one's run-up. The marker lands in the
 * right place without a cut too (remapThroughSegments).
 */
const MIN_PIECE_MS = 1000

/**
 * This much of the sound before a piece goes with it, and is cut off again once
 * decoded. A frame can need the ones before it: an MP3 frame keeps part of its
 * sound in them (up to 0.4 s back, at 8 kHz), an AAC frame overlaps with the
 * last. Decoded from the cut itself, a piece's first sound was wrong or missing,
 * and a chapter that starts talking right at its mark lost its first letters.
 */
const RUN_UP_MS = 500

/**
 * Where to cut (ms): at the chapter starts, plus extra cuts so no piece is much
 * longer than `maxMs`. Always begins at 0. `durationMs` 0: length not known.
 * Pure + unit-testable.
 */
export function buildSegmentBoundaries(startsMs: number[], durationMs: number, maxMs = Infinity): number[] {
  const clean = [0]
  for (const t of [...startsMs].sort((a, b) => a - b)) {
    const roomAfter = durationMs > 0 ? durationMs - t : Infinity
    if (t - clean[clean.length - 1] >= MIN_PIECE_MS && roomAfter >= MIN_PIECE_MS) clean.push(t)
  }
  if (durationMs <= 0) return clean

  return clean.flatMap((start, i) => {
    const next = clean[i + 1] ?? durationMs
    const cuts = [start]
    for (let t = start; next - t >= maxMs + MIN_PIECE_MS; ) cuts.push((t += maxMs))
    return cuts
  })
}

/** A file the split made, and which part of the source it is (ms). */
interface SplitFile {
  data: Blob
  startMs: number
  endMs: number
}

/** One piece of the source, to encode by itself. */
export interface Piece {
  /** Where it starts in the source (ms): the first frame at or after the cut asked for. */
  startMs: number
  /** Its length (ms), without the run-up. */
  lengthMs: number
  /** How much of the sound before it comes first (ms). */
  runUpMs: number
  /** The files it is in, in order. */
  files: SplitFile[]
}

/**
 * The pieces, from the files a split at every cut and every run-up made: the
 * first piece, the run-up of the second, the second, the run-up of the third, …
 * A run-up is the end of one piece as well as what comes before the next. There
 * are fewer files than asked for when the source ends sooner than its tags
 * said; the last can then be a run-up without its piece. Pure + unit-testable.
 */
export function piecesFromSplit(files: SplitFile[]): Piece[] {
  const pieces: Piece[] = []
  for (let i = 0; i < files.length; i += 2) {
    const { startMs } = files[i]
    const own = files.slice(Math.max(0, i - 1), i + 2)
    pieces.push({ startMs, lengthMs: own[own.length - 1].endMs - startMs, runUpMs: startMs - own[0].startMs, files: own })
  }
  return pieces
}

/**
 * Split `input` at `boundariesMs` (see buildSegmentBoundaries) by copying its
 * audio, which is quick and takes little memory. The pieces come out as Blobs,
 * so none stays in this instance's memory while the workers encode them.
 */
export async function splitForEncoding(
  ffmpeg: FFmpeg,
  /** `ext`: the source's own extension. */
  o: { input: string; ext: string; boundariesMs: number[] },
): Promise<{ pieces: Piece[]; ext: string }> {
  const cutsMs = o.boundariesMs.slice(1).flatMap((ms) => [ms - RUN_UP_MS, ms])
  const split = (ext: string) =>
    runFFmpeg(ffmpeg, [
      '-hide_banner', '-i', o.input, '-vn', '-c:a', 'copy',
      '-f', 'segment', '-segment_times', cutsMs.map((ms) => (ms / 1000).toFixed(3)).join(','),
      '-segment_list', SPLIT_LIST_PATH, '-segment_list_type', 'csv',
      '-reset_timestamps', '1', `split_%03d.${ext}`,
    ])
  let ext = ANY_AUDIO_SEGMENT_EXT
  let taken = 0
  const deleteRest = async () => {
    for (let i = taken; i <= cutsMs.length; i++) await deleteQuietly(ffmpeg, splitPath(i, ext))
  }
  try {
    try {
      await split(ext)
    } catch (err) {
      // Only some rare kinds of AIFF don't go into Matroska; those go into their own format.
      if (!(err instanceof FFmpegExitError && err.kind === 'unknown')) throw err
      await deleteRest()
      ext = copySegmentExtension(o.ext)
      await split(ext)
    }
    const made = parseSegmentList(new TextDecoder().decode(ownedBytes(await ffmpeg.readFile(SPLIT_LIST_PATH))))
    if (!made) throw new Error("couldn't read which pieces the split made")
    const files: SplitFile[] = []
    for (const part of made) files.push({ ...part, data: await takeBlob(ffmpeg, splitPath(taken++, ext)) })
    return { pieces: piecesFromSplit(files), ext }
  } finally {
    await deleteRest()
    await deleteQuietly(ffmpeg, SPLIT_LIST_PATH)
  }
}

async function deleteQuietly(ffmpeg: FFmpeg, path: string): Promise<void> {
  try {
    await ffmpeg.deleteFile(path)
  } catch {
    // never written, or the instance was terminated (cancel)
  }
}

/**
 * ffmpeg args to encode one piece to AAC, given the list of its files.
 * `lengthMs` null for the last piece: it goes on to the end of the source. Pure.
 */
export function buildPieceEncodeArgs(o: {
  list: string
  output: string
  bitrate: Bitrate
  runUpMs: number
  lengthMs: number | null
  mix?: string
}): string[] {
  // Only the frames that start in the piece itself, a millisecond early because
  // their times are rounded. Whole frames: cut at a time, a few samples of the
  // run-up stayed, which AAC fills up to a whole frame with silence. (The end
  // matters for WMA, which comes out of the decoder a frame late.)
  const at = (ms: number) => ((ms - 1) / 1000).toFixed(6)
  const own: string[] = []
  if (o.runUpMs > 0) own.push(`gte(t,${at(o.runUpMs)})`)
  if (o.lengthMs != null) own.push(`lt(t,${at(o.runUpMs + o.lengthMs)})`)
  const filters: string[] = []
  if (own.length > 0) filters.push(`aselect='${own.join('*')}'`)
  if (o.mix) filters.push(o.mix)
  return [
    '-hide_banner', '-f', 'concat', '-i', o.list, '-vn',
    ...(filters.length > 0 ? ['-af', filters.join(',')] : []),
    // Time is counted from the samples, not taken from the pieces: Matroska
    // rounds it to whole milliseconds, and frames of uneven length made a piece
    // look 1% shorter than it is, which put the markers after it too early.
    '-async', '-1',
    '-c:a', 'aac', '-b:a', `${o.bitrate}k`, o.output,
  ]
}

/** How many pieces to encode in parallel — scales with CPU, capped at 3. */
export function encodeConcurrency(count: number): number {
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency ?? 4) : 4
  return Math.min(3, count, Math.max(1, Math.floor(cores / 2)))
}

/**
 * Encode the pieces of a split to AAC across a pool of worker instances. Each
 * worker mounts its piece (never copied in), encodes it, and hands the result
 * back as a Blob. Returns the encoded parts and each part's decoded length in
 * seconds (null if unreadable). `onProgress` gets the share of the audio done
 * with the time left, and how many pieces are done. Each piece weighs by its
 * length: a 50-minute chapter moves the bar five times as far as a 10-minute
 * one, and the bar keeps pace with the clock.
 */
export async function encodePiecesInWorkers(
  pieces: Piece[],
  o: {
    /** The extension of the pieces' files. */
    ext: string
    bitrate: Bitrate
    /** Mix left and right into one channel. */
    mono: boolean
    onProgress: (progress: EncodeProgress, completed: number) => void
  },
): Promise<{ parts: Blob[]; decodedSec: Array<number | null> }> {
  const count = pieces.length
  const parts = new Array<Blob>(count)
  const decodedSec = new Array<number | null>(count).fill(null)
  let completed = 0
  // Once a piece fails the run is over: the other workers take no new piece and
  // report nothing more. Their last report used to come after the failure (the
  // page stops them, and a stopped run still "finished"), and put the bar back
  // over the error: the page sat on "2 of 2 done, 90%" for good.
  let failed = false
  const concurrency = encodeConcurrency(count)
  const pace = trackEncode({ weights: pieces.map((p) => p.lengthMs), order: pieces.map((_, i) => i), workers: concurrency })
  const report = () => {
    if (!failed) o.onProgress(pace.progress(), completed)
  }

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
        const idx = pace.next()
        if (idx === undefined) break

        const { files, runUpMs, lengthMs } = pieces[idx]
        const sources = files.map((f, i) => ({ name: `${i}.${o.ext}`, data: f.data, durationSec: (f.endMs - f.startMs) / 1000 }))
        const output = `out_${idx}.m4a`
        // Of its own length: what ffmpeg reads has the run-up in it too.
        const stopWatching = watchProgress(
          worker,
          (share) => {
            pace.update(idx, share)
            report()
          },
          lengthMs / 1000,
        )
        try {
          await mountBlobs(worker, SOURCE_DIR, [...sources, { name: 'list.txt', data: new Blob([buildTimedConcatList(sources)]) }])
          try {
            await runEncode(
              worker,
              (mix) =>
                buildPieceEncodeArgs({
                  list: `${SOURCE_DIR}/list.txt`,
                  output,
                  bitrate: o.bitrate,
                  runUpMs,
                  lengthMs: idx < count - 1 ? lengthMs : null,
                  mix,
                }),
              o.mono,
            )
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
          stopWatching()
          pace.finish(idx)
          completed++
          report()
        }
      }
    } finally {
      releaseWorkerFFmpeg(worker)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()))
  return { parts, decodedSec }
}
