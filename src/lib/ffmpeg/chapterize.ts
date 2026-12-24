'use client'

import type { FFmpeg } from '@ffmpeg/ffmpeg'
import type { Bitrate, ConversionMetadata, ConversionProgress } from '@/types'
import { ffmpegLoadingLabel, getFFmpeg } from './client'
import { loadEngine } from './engine'
import { allKnown, buildTimedConcatList, remapThroughSegments } from './concatPlan'
import { OWN_COVER_ARGS } from './cover'
import { humanizeFfmpegError, noteFailureStep, SOURCE_CHANGED_ADD_AGAIN, type FailureStep } from './errors'
import { buildEditMetadata, readOtherTags, type EditChapter } from './editM4b'
import { mountBlobs, takeBlob, unmount } from './files'
import { parseM4bProbe } from './probeM4b'
import { buildMergeMuxArgs } from './mergeM4b'
import { runEncode } from './mono'
import { buildSegmentBoundaries, encodeConcurrency, encodePiecesInWorkers, splitForEncoding } from './segments'
import { resizeCoverImage } from '@/lib/image/resize'
import { runFFmpeg, watchProgress } from './run'

const OUTPUT_PATH = 'chapterize_out.m4b'
const META_PATH = 'chapterize_meta.ffmeta'
const COVER_PATH = 'chapterize_cover.jpg'
const LIST_PATH = 'chapterize_list.txt'
// The source and the re-encoded pieces are mounted, not copied in (see files.ts).
const INPUT_DIR = '/mnt_chapterize_in'
const PARTS_DIR = '/mnt_chapterize_parts'

// Cap on how long one piece can be. Bounds peak memory (the whole file is never
// re-encoded in one pass) regardless of how few chapters the user set — this is
// what stops long books from OOMing.
const MAX_SEG_MS = 20 * 60 * 1000

/** Inputs that are books already, whose own tags carry over (see chapterizeFile). */
const MP4_FAMILY = new Set(['m4b', 'm4a', 'mp4'])

const encName = (i: number) => `ch_enc_${String(i).padStart(3, '0')}.m4a`

export type ChapterizeCoverMode = 'keep' | 'replace' | 'remove'

/**
 * Split the timeline into equal chapters — either a fixed `count`, or one every
 * `intervalMs`. Always starts at 0; none starts in the last second (an hour and
 * 10 ms in parts of 20 minutes is three chapters, not a fourth of 10 ms).
 * Pure + unit-testable.
 */
export function proposeEqualChapters(
  durationMs: number,
  opts: { count?: number; intervalMs?: number },
): number[] {
  if (durationMs <= 0) return [0]
  if (opts.intervalMs && opts.intervalMs > 0) {
    const starts = [0]
    for (let t = opts.intervalMs; durationMs - t >= 1000; t += opts.intervalMs) starts.push(Math.round(t))
    return starts
  }
  const count = Math.max(1, Math.floor(opts.count ?? 1))
  const step = durationMs / count
  return Array.from({ length: count }, (_, i) => Math.round(i * step))
}

/**
 * How long each chapter in the list runs: from its start to the next later
 * start, or to the end of the file. The list needn't be in order (it is
 * sorted only when a time loses focus). Null for a time that isn't one, one
 * at or past the end, one that appears twice (the list marks those), or a
 * last chapter when the file's length is unknown. Pure + unit-testable.
 */
export function chapterLengthsMs(starts: Array<number | null>, durationMs: number): Array<number | null> {
  const usable = (s: number | null): s is number => s != null && s >= 0 && (durationMs <= 0 || s < durationMs)
  const counts = new Map<number, number>()
  for (const s of starts) if (usable(s)) counts.set(s, (counts.get(s) ?? 0) + 1)
  const sorted = [...counts.keys()].sort((a, b) => a - b)
  return starts.map((s) => {
    if (!usable(s) || counts.get(s)! > 1) return null
    const next = sorted[sorted.indexOf(s) + 1]
    if (next != null) return next - s
    return durationMs > 0 ? durationMs - s : null
  })
}

/**
 * ffmpeg args to re-encode a single input to AAC and mux it into an M4B with our
 * chapter markers (and optional cover). Used for the SERIAL fallback (short
 * files). `coverPath` null means no cover. Pure.
 */
export function buildChapterizeArgs(o: {
  input: string
  coverPath: string | null
  metaPath: string
  bitrate: Bitrate
  output: string
  /** The filter that makes one channel of the source's (mono.ts). */
  mix?: string
}): string[] {
  const args = ['-hide_banner', '-i', o.input]
  if (o.coverPath) args.push('-i', o.coverPath)
  args.push('-i', o.metaPath)
  const metaIdx = o.coverPath ? 2 : 1
  args.push('-map', '0:a')
  // The cover is always one we made (resizeCoverImage): copied in as it is.
  if (o.coverPath) args.push('-map', '1', ...OWN_COVER_ARGS, '-disposition:v', 'attached_pic')
  args.push(
    '-map_metadata', String(metaIdx),
    '-map_chapters', String(metaIdx),
    ...(o.mix ? ['-af', o.mix] : []),
    '-c:a', 'aac',
    '-b:a', `${o.bitrate}k`,
    '-metadata', 'media_type=2',
    '-metadata:s:a', 'pgap=1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    o.output,
  )
  return args
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : 'bin'
}

export interface ChapterizeOptions {
  file: File
  chapters: EditChapter[]
  metadata: ConversionMetadata
  cover: { mode: ChapterizeCoverMode; file?: File | null }
  bitrate: Bitrate
  /** Mix left and right into one channel. */
  mono?: boolean
  durationMs: number
  onProgress?: (p: ConversionProgress) => void
}

/**
 * What the user reads when not even ffmpeg can tell how long the file is: the
 * last chapter would have no end, and ffmpeg refuses that.
 */
export const UNKNOWN_LENGTH =
  "Couldn't tell how long this file is, so the chapters can't be placed. The file may be damaged."

/**
 * The chapters that start inside a file of `durationMs`, in order; the first
 * always stays. A chapter past the end has no audio, and as the last one it
 * would end before it starts, which ffmpeg refuses. Pure + unit-testable.
 */
export function chaptersWithin(chapters: EditChapter[], durationMs: number): EditChapter[] {
  return [...chapters].sort((a, b) => a.startMs - b.startMs).filter((c, i) => i === 0 || c.startMs < durationMs)
}

/** The file's length as ffmpeg reads it from the header, in ms, or null. */
async function headerDurationMs(ffmpeg: FFmpeg, path: string): Promise<number | null> {
  const lines: string[] = []
  const onLog = ({ message }: { message: string }) => {
    lines.push(message)
  }
  ffmpeg.on('log', onLog)
  try {
    // No output file: ffmpeg exits non-zero after printing the header, which
    // is all we need. `-v info`: the level persists across runs on one instance.
    await ffmpeg.exec(['-hide_banner', '-v', 'info', '-i', path])
  } catch {
    // expected
  } finally {
    ffmpeg.off('log', onLog)
  }
  const ms = parseM4bProbe(lines).durationMs
  return ms != null && ms > 0 ? ms : null
}

/**
 * Turn a single audio file into a chaptered M4B: the file is split into
 * chapter-sized pieces, each re-encoded to AAC in parallel (so long books don't
 * exhaust memory), then concatenated and muxed with the given chapter markers,
 * metadata, and cover. Short files use a single serial re-encode. All in-browser.
 */
export async function chapterizeFile(opts: ChapterizeOptions): Promise<Blob> {
  const { file, metadata, cover, bitrate, mono = false, onProgress } = opts
  const emit = (p: ConversionProgress) => onProgress?.(p)

  emit({ status: 'loading-ffmpeg', percent: 2, label: ffmpegLoadingLabel() })
  const ffmpeg = await loadEngine(emit, 'chapterize')

  const inputExt = fileExtension(file.name)
  const inputName = `in.${inputExt}`
  const inputPath = `${INPUT_DIR}/${inputName}`
  const tempPaths: string[] = []
  // Where it was if it fails, for the failure count (see noteFailureStep).
  let step: FailureStep = 'reading'

  try {
    emit({ status: 'encoding', percent: 4, label: 'Reading file…' })
    await mountBlobs(ffmpeg, INPUT_DIR, [{ name: inputName, data: file }])

    // The page reads the length from the tags or the browser's player; when
    // neither could, ffmpeg still can. Without one the last chapter ended at
    // 0, which ffmpeg refused as "Cannot allocate memory": a memory error to
    // the user, for a file that was fine.
    let durationMs = opts.durationMs > 0 ? opts.durationMs : ((await headerDurationMs(ffmpeg, inputPath)) ?? 0)
    if (durationMs <= 0) throw new Error(UNKNOWN_LENGTH)
    let chapters = chaptersWithin(opts.chapters, durationMs)
    // An M4B (or M4A, MP4) gets its chapters redone but stays the same book:
    // the tags the form has no field for (track, comment, copyright, …) are
    // kept, as the editor keeps them. Other files' tags (an MP3's track number
    // of a CD set, say) don't describe the book, so they stay behind.
    const otherTags = MP4_FAMILY.has(inputExt) ? await readOtherTags(ffmpeg, inputPath) : []

    // Cover (resized JPEG) — both "keep" and "replace" supply a File.
    step = 'cover'
    let coverPath: string | null = null
    if (cover.mode !== 'remove' && cover.file) {
      const resized = await resizeCoverImage(cover.file)
      await ffmpeg.writeFile(COVER_PATH, new Uint8Array(await resized.arrayBuffer()))
      coverPath = COVER_PATH
      tempPaths.push(COVER_PATH)
    }

    // Our chapter markers (independent of where the audio is physically split).
    await ffmpeg.writeFile(META_PATH, new TextEncoder().encode(buildEditMetadata(metadata, chapters, durationMs, otherTags)))
    tempPaths.push(META_PATH)

    const boundaries = buildSegmentBoundaries(chapters.map((c) => c.startMs), durationMs, MAX_SEG_MS)
    const useParallel = boundaries.length >= 2 && encodeConcurrency(boundaries.length) >= 1

    if (useParallel) {
      // 1. Split the input into pieces by stream copy (fast, low memory).
      step = 'splitting'
      emit({ status: 'encoding', percent: 6, label: 'Splitting into chapters…' })
      const { pieces, ext } = await splitForEncoding(ffmpeg, { input: inputPath, ext: inputExt, boundariesMs: boundaries })
      await unmount(ffmpeg, INPUT_DIR)
      const count = pieces.length
      const starts = pieces.map((p) => p.startMs)

      // A file that ends sooner than the page thought (a length from the tags
      // can be an estimate) has no pieces for the times past its end, and the
      // chapters there have no audio: they are dropped instead of failing the run.
      if (count < boundaries.length) {
        durationMs = starts[count - 1] + pieces[count - 1].lengthMs
        chapters = chaptersWithin(chapters, durationMs)
      }

      // 2. Re-encode each piece to AAC across workers.
      step = 'encoding'
      const { parts, decodedSec } = await encodePiecesInWorkers(pieces, {
        ext,
        bitrate,
        mono,
        onProgress: ({ fraction, remainingMs }, done) =>
          emit({
            status: 'encoding',
            percent: Math.min(85, 10 + Math.round(fraction * 75)),
            label: `Encoding chapters… (${done} of ${count} done)`,
            fraction,
            remainingMs,
          }),
      })
      // The pieces of the original are done with: let the browser free them
      // before the join, which they made the run's memory peak (see compress.ts).
      pieces.length = 0
      step = 'joining'
      await mountBlobs(ffmpeg, PARTS_DIR, parts.map((data, i) => ({ name: encName(i), data })))

      // 3. Concat the pieces with their real decoded lengths + attach our
      // chapters/cover. Re-encoding makes each piece slightly longer, so the
      // markers are moved through the pieces to stay on the audio.
      const listBody = buildTimedConcatList(
        decodedSec.map((durationSec, i) => ({ name: `${PARTS_DIR}/${encName(i)}`, durationSec })),
      )
      await ffmpeg.writeFile(LIST_PATH, new TextEncoder().encode(listBody))
      tempPaths.push(LIST_PATH)
      const known = allKnown(decodedSec)
      const moved = known
        ? chapters.map((c) => ({ ...c, startMs: remapThroughSegments(c.startMs, starts, known) }))
        : chapters
      const totalMs = known ? known.reduce((a, s) => a + s * 1000, 0) : durationMs
      await ffmpeg.writeFile(META_PATH, new TextEncoder().encode(buildEditMetadata(metadata, moved, totalMs, otherTags)))

      // Only the bar moves here: without `fraction` no time left is shown, which
      // is that of the encoding.
      const joined = (share: number) =>
        emit({ status: 'muxing', percent: 88 + Math.round(share * 11), label: 'Finalizing audiobook…' })
      joined(0)
      tempPaths.push(OUTPUT_PATH)
      const stopWatching = watchProgress(ffmpeg, joined, totalMs / 1000)
      try {
        await runFFmpeg(ffmpeg, buildMergeMuxArgs({ listPath: LIST_PATH, coverPath, metaPath: META_PATH, output: OUTPUT_PATH, ownCover: true }))
      } finally {
        stopWatching()
      }
      await unmount(ffmpeg, PARTS_DIR)
      // Likewise the encoded pieces, before the finished book is read out.
      parts.length = 0

      step = 'reading_output'
      const blob = await takeBlob(ffmpeg, OUTPUT_PATH)
      emit({ status: 'done', percent: 100, label: 'Done.' })
      return blob
    }

    // ---- Serial fallback (short file / single segment): one re-encode exec ----
    step = 'encoding'
    const report = (fraction: number) =>
      emit({ status: 'encoding', percent: 10 + Math.round(fraction * 89), label: 'Encoding audiobook…', fraction })
    report(0)
    tempPaths.push(OUTPUT_PATH)
    const stopWatching = watchProgress(ffmpeg, report, durationMs / 1000)
    try {
      await runEncode(
        ffmpeg,
        (mix) => buildChapterizeArgs({ input: inputPath, coverPath, metaPath: META_PATH, bitrate, output: OUTPUT_PATH, mix }),
        mono,
        // Without `fraction` the time left starts over with it (useEta).
        () => emit({ status: 'encoding', percent: 10, label: 'Encoding audiobook…' }),
      )
    } finally {
      stopWatching()
    }
    await unmount(ffmpeg, INPUT_DIR)

    step = 'reading_output'
    const blob = await takeBlob(ffmpeg, OUTPUT_PATH)
    emit({ status: 'done', percent: 100, label: 'Done.' })
    return blob
  } catch (err) {
    const failure = noteFailureStep(err, step)
    console.error('mp3tom4b chapterize failed:', failure)
    emit({ status: 'error', percent: 0, label: humanizeFfmpegError(failure, { wholeBook: true, sourceChanged: SOURCE_CHANGED_ADD_AGAIN }) })
    throw failure
  } finally {
    await unmount(ffmpeg, INPUT_DIR)
    await unmount(ffmpeg, PARTS_DIR)
    for (const path of tempPaths) {
      try {
        await ffmpeg.deleteFile(path)
      } catch {
        // already taken, or the instance was terminated (cancel) — ignore
      }
    }
  }
}
