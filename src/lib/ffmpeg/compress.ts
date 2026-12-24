'use client'

import type { Bitrate, ConversionProgress } from '@/types'
import { ffmpegLoadingLabel } from './client'
import { loadEngine } from './engine'
import { replaceChapters } from './chapters'
import { allKnown, buildTimedConcatList, remapThroughSegments } from './concatPlan'
import { COVER_CODEC_ARGS } from './cover'
import { humanizeFfmpegError, noteFailureStep, type FailureStep } from './errors'
import { mountBlobs, ownedBytes, takeBlob, unmount } from './files'
import { runEncode } from './mono'
import { buildSegmentBoundaries, encodeConcurrency, encodePiecesInWorkers, splitForEncoding } from './segments'
import { parseChapters, type Chapter } from './splitChapters'
import { runFFmpeg, watchProgress } from './run'

const OUTPUT_PATH = 'compress_out.m4b'
const META_PATH = 'compress_meta.ffmeta'
const COVER_PATH = 'compress_cover.jpg'
const LIST_PATH = 'compress_list.txt'
// The source and the re-encoded pieces are mounted, not copied in (see files.ts).
const INPUT_DIR = '/mnt_compress_in'
const PARTS_DIR = '/mnt_compress_parts'

const encName = (i: number) => `enc_${String(i).padStart(3, '0')}.m4a`

export interface CompressOptions {
  file: File
  bitrate: Bitrate
  /** Mix left and right into one channel. */
  mono?: boolean
  /** Whether the source has an embedded cover (mjpeg attached_pic) to preserve. */
  hasCover: boolean
  /**
   * Total duration in ms, from the probe: no piece is cut off right at the end,
   * and a book done in one go is measured against it.
   */
  durationMs?: number
  onProgress?: (p: ConversionProgress) => void
}

export interface CompressArgsOptions {
  input: string
  output: string
  bitrate: Bitrate
  hasCover: boolean
  /** The filter that makes one channel of the source's (mono.ts). */
  mix?: string
}

/**
 * Build the ffmpeg argument list for the SERIAL path: re-encode the audio to a
 * lower AAC bitrate in one exec while copying the cover, chapters, and metadata
 * through unchanged. Used for chapterless files and single-core devices. Pure.
 */
export function buildCompressArgs(opts: CompressArgsOptions): string[] {
  const { input, output, bitrate, hasCover, mix } = opts
  const args = [
    '-hide_banner',
    '-i', input,
    '-map', '0:a',
    '-map', '0:v?',
    ...(mix ? ['-af', mix] : []),
    '-c:a', 'aac',
    '-b:a', `${bitrate}k`,
    '-c:v', 'copy',
  ]
  if (hasCover) {
    args.push('-disposition:v', 'attached_pic')
  }
  args.push(
    '-map_metadata', '0',
    '-map_chapters', '0',
    // stik=2 marks the file as an Audiobook (resume position, correct shelf);
    // pgap enables gapless playback. Set after -map_metadata so they win.
    '-metadata', 'media_type=2',
    '-metadata:s:a', 'pgap=1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    output,
  )
  return args
}

/**
 * ffmpeg args for the final concat + remux of the re-encoded segments, carrying
 * the original chapters + metadata (from the ffmetadata dump) and the cover. Pure.
 * `coverPath` null means the source had no cover.
 */
export function buildParallelMuxArgs(o: {
  listPath: string
  coverPath: string | null
  metaPath: string
  output: string
}): string[] {
  const args = ['-hide_banner', '-f', 'concat', '-safe', '0', '-i', o.listPath]
  if (o.coverPath) args.push('-i', o.coverPath)
  args.push('-i', o.metaPath)
  const metaIdx = o.coverPath ? 2 : 1
  args.push('-map', '0:a')
  if (o.coverPath) args.push('-map', '1', ...COVER_CODEC_ARGS, '-disposition:v', 'attached_pic')
  args.push(
    '-map_metadata', String(metaIdx),
    '-map_chapters', String(metaIdx),
    '-c:a', 'copy',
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
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
  return ext === 'm4b' || ext === 'm4a' ? ext : 'm4b'
}

/**
 * Shrink an existing M4B/M4A to a lower bitrate, preserving chapters, metadata,
 * and cover. Chaptered books are split at chapter boundaries and re-encoded in
 * parallel (≈2–3× faster); chapterless files fall back to a single serial exec.
 * All in-browser; the file is never uploaded.
 */
export async function compressM4B(opts: CompressOptions): Promise<Blob> {
  const { file, bitrate, mono = false, hasCover, durationMs, onProgress } = opts
  const emit = (p: ConversionProgress) => onProgress?.(p)

  emit({ status: 'loading-ffmpeg', percent: 2, label: ffmpegLoadingLabel() })
  const ffmpeg = await loadEngine(emit, 'compression')

  const inputExt = fileExtension(file.name)
  const inputName = `in.${inputExt}`
  const inputPath = `${INPUT_DIR}/${inputName}`
  const tempPaths: string[] = []
  // Where it was if it fails, for the failure count (see noteFailureStep).
  let step: FailureStep = 'reading'

  try {
    emit({ status: 'encoding', percent: 4, label: 'Reading file…' })
    await mountBlobs(ffmpeg, INPUT_DIR, [{ name: inputName, data: file }])

    // Dump original global metadata + chapters once; drives the split decision
    // and is reused verbatim in the parallel final mux.
    let chapters: Chapter[] = []
    let metaText = ''
    try {
      await ffmpeg.exec(['-hide_banner', '-i', inputPath, '-f', 'ffmetadata', META_PATH])
      tempPaths.push(META_PATH)
      metaText = new TextDecoder().decode(ownedBytes(await ffmpeg.readFile(META_PATH)))
      chapters = parseChapters(metaText)
    } catch {
      chapters = []
    }

    const boundaries = buildSegmentBoundaries(chapters.map((c) => c.startMs), durationMs ?? 0)
    const useParallel = boundaries.length >= 2 && encodeConcurrency(boundaries.length) > 1

    if (useParallel) {
      // Extract the cover once (re-embedded at the final mux).
      let coverPath: string | null = null
      if (hasCover) {
        try {
          await ffmpeg.exec(['-hide_banner', '-i', inputPath, '-an', '-map', '0:v', '-c', 'copy', COVER_PATH])
          coverPath = COVER_PATH
          tempPaths.push(COVER_PATH)
        } catch {
          coverPath = null
        }
      }

      emit({ status: 'encoding', percent: 8, label: 'Splitting into chapters…' })
      step = 'splitting'
      // Two chapters close together share a piece, so there can be fewer pieces
      // than chapters.
      const { pieces, ext } = await splitForEncoding(ffmpeg, { input: inputPath, ext: inputExt, boundariesMs: boundaries })
      await unmount(ffmpeg, INPUT_DIR)
      const count = pieces.length
      const pieceStarts = pieces.map((p) => p.startMs)

      step = 'encoding'
      const { parts, decodedSec } = await encodePiecesInWorkers(pieces, {
        ext,
        bitrate,
        mono,
        onProgress: ({ fraction, remainingMs }, done) =>
          emit({
            status: 'encoding',
            percent: Math.min(90, 15 + Math.round(fraction * 75)),
            label: `Compressing chapters… (${done} of ${count} done)`,
            fraction,
            remainingMs,
          }),
      })
      // The pieces of the original are done with: let the browser free them
      // before the join. Holding them, the join was the run's memory peak: a
      // Windows laptop ran out there on a 26-hour book, for which all of
      // Chrome reached 4.2 GB (about 3.5 GB with the pieces let go).
      pieces.length = 0
      step = 'joining'
      await mountBlobs(ffmpeg, PARTS_DIR, parts.map((data, i) => ({ name: encName(i), data })))

      // Join with each piece's real decoded length, and move every chapter
      // marker by the same amount, so the markers stay on the audio.
      const listBody = buildTimedConcatList(
        decodedSec.map((durationSec, i) => ({ name: `${PARTS_DIR}/${encName(i)}`, durationSec })),
      )
      await ffmpeg.writeFile(LIST_PATH, new TextEncoder().encode(listBody))
      tempPaths.push(LIST_PATH)
      const known = allKnown(decodedSec)
      if (known) {
        const starts = chapters.map((c) => remapThroughSegments(c.startMs, pieceStarts, known))
        const totalMs = known.reduce((a, s) => a + s * 1000, 0)
        const marks = chapters.map((c, i) => ({ title: c.title, startMs: starts[i], endMs: starts[i + 1] ?? totalMs }))
        await ffmpeg.writeFile(META_PATH, new TextEncoder().encode(replaceChapters(metaText, marks)))
      }

      // Only the bar moves here: without `fraction` no time left is shown, which
      // is that of the encoding.
      const joined = (share: number) =>
        emit({ status: 'muxing', percent: 92 + Math.round(share * 7), label: 'Finalizing audiobook…' })
      joined(0)
      tempPaths.push(OUTPUT_PATH)
      const stopWatching = watchProgress(ffmpeg, joined, known ? known.reduce((a, s) => a + s, 0) : (durationMs ?? 0) / 1000)
      try {
        await runFFmpeg(ffmpeg, buildParallelMuxArgs({ listPath: LIST_PATH, coverPath, metaPath: META_PATH, output: OUTPUT_PATH }))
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

    // ---- Serial fallback (chapterless / single-core): one re-encode exec ----
    const report = (fraction: number) =>
      emit({ status: 'encoding', percent: 10 + Math.round(fraction * 89), label: 'Compressing audio…', fraction })
    report(0)
    tempPaths.push(OUTPUT_PATH)
    const stopWatching = watchProgress(ffmpeg, report, (durationMs ?? 0) / 1000)
    step = 'encoding'
    try {
      await runEncode(
        ffmpeg,
        (mix) => buildCompressArgs({ input: inputPath, output: OUTPUT_PATH, bitrate, hasCover, mix }),
        mono,
        // Without `fraction` the time left starts over with it (useEta).
        () => emit({ status: 'encoding', percent: 10, label: 'Compressing audio…' }),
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
    console.error('mp3tom4b compression failed:', failure)
    emit({ status: 'error', percent: 0, label: humanizeFfmpegError(failure, { wholeBook: true }) })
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
