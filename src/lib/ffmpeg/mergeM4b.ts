'use client'

import type { Bitrate, ConversionMetadata, ConversionProgress } from '@/types'
import { ffmpegLoadingLabel } from './client'
import { encodeWeights } from './encodePace'
import { loadEngine } from './engine'
import { COVER_CODEC_ARGS, OWN_COVER_ARGS } from './cover'
import { humanizeFfmpegError, noteFailureStep, type FailureStep } from './errors'
import { buildFFMetadata, buildGlobalMetadata } from './chapters'
import { mountBlobs, takeBlob, unmount } from './files'
import type { ChapterMark } from './types'
import type { Chapter } from './splitChapters'
import type { AudioStreamInfo } from './probeM4b'
import { resizeCoverImage } from '@/lib/image/resize'
import { runFFmpeg, watchProgress } from './run'
import { estimateOutputBytes, formatEstimatedSize, LIKELY_TOO_BIG_BYTES } from '@/lib/audio/bitrate'

const OUTPUT_PATH = 'merge_out.m4b'
const META_PATH = 'merge_meta.ffmeta'
const COVER_PATH = 'merge_cover.jpg'
const LIST_PATH = 'merge_list.txt'
const partName = (i: number) => `merge_part_${String(i).padStart(3, '0')}.m4a`
// Inputs and parts are mounted, not copied in (see files.ts).
const INPUT_DIR = '/mnt_merge_in'
const PARTS_DIR = '/mnt_merge_parts'

export type MergeChapterMode = 'keep' | 'perFile'
export type MergeCoverMode = 'keep' | 'replace' | 'remove'

/** One input file's timeline, used to build the merged chapter list. */
export interface MergePart {
  chapters: Chapter[]
  durationMs: number
  /** Fallback title for a chapterless part / the "one chapter per file" mode. */
  title: string
}

export interface ReencodeTarget {
  sampleRate: number
  /** 1 (mono) or 2 (stereo). */
  channels: number
}

export interface Compatibility {
  /** True when every input shares the same AAC codec/sample rate/channels, so
   *  the parts can be stream-copied instead of re-encoded. */
  canCopy: boolean
  /** The common AAC target used when re-encoding is required. */
  target: ReencodeTarget
}

/**
 * Decide whether the inputs can be concatenated with `-c copy` (fast, lossless)
 * or must be re-encoded to a common AAC target. Copy is only safe when every
 * stream is AAC with identical sample rate and channel layout. Pure.
 */
export function analyzeCompatibility(streams: AudioStreamInfo[]): Compatibility {
  const rates = streams.map((s) => s.sampleRate).filter((r): r is number => typeof r === 'number' && r > 0)
  const sampleRate = rates.length ? Math.max(...rates) : 44100
  const allMono = streams.length > 0 && streams.every((s) => s.channelLayout === 'mono')
  const target: ReencodeTarget = { sampleRate, channels: allMono ? 1 : 2 }

  const first = streams[0]
  const canCopy =
    streams.length > 0 &&
    first.codec === 'aac' &&
    streams.every(
      (s) =>
        s.codec === 'aac' &&
        s.sampleRate != null &&
        s.channelLayout != null &&
        s.codec === first.codec &&
        s.sampleRate === first.sampleRate &&
        s.channelLayout === first.channelLayout,
    )

  return { canCopy, target }
}

/**
 * Build the merged ffmetadata (global tags + [CHAPTER] blocks). Each part's
 * chapters are shifted onto a continuous timeline by the cumulative duration of
 * the parts before it. In 'keep' mode a part contributes its own chapters (a
 * chapterless part becomes one chapter titled by the file); in 'perFile' mode
 * every part becomes a single chapter titled by the file. Chapter ENDs are
 * derived from the next start (or the total duration), keeping the list
 * contiguous. Pure + unit-testable.
 */
export function buildMergeMetadata(
  metadata: ConversionMetadata,
  parts: MergePart[],
  opts: { chapterMode?: MergeChapterMode } = {},
): string {
  const chapterMode = opts.chapterMode ?? 'keep'

  const global: string[] = [';FFMETADATA1', ...buildGlobalMetadata(metadata)]

  const starts: { title: string; startMs: number }[] = []
  let offset = 0
  parts.forEach((part, i) => {
    const partTitle = part.title.trim() || `Part ${i + 1}`
    if (chapterMode === 'perFile' || part.chapters.length === 0) {
      starts.push({ title: partTitle, startMs: offset })
    } else {
      for (const c of part.chapters) {
        starts.push({ title: c.title.trim() || `Chapter ${starts.length + 1}`, startMs: offset + c.startMs })
      }
    }
    offset += part.durationMs
  })
  const total = offset

  starts.sort((a, b) => a.startMs - b.startMs)
  const marks: ChapterMark[] = starts.map((s, i) => ({
    title: s.title,
    startMs: s.startMs,
    // A last mark can sit just past the end of its audio; one that ends before
    // it starts is refused by ffmpeg.
    endMs: i < starts.length - 1 ? starts[i + 1].startMs : Math.max(total, s.startMs),
  }))

  const chapterBody = buildFFMetadata(marks).replace(/^;FFMETADATA1\n/, '')
  return `${global.join('\n')}\n${chapterBody}`
}

/** The concat demuxer list body referencing the per-part intermediates. Pure. */
export function buildConcatList(names: string[]): string {
  return names.map((n) => `file '${n}'`).join('\n') + '\n'
}

/** ffmpeg args to make a uniform audio-only COPY intermediate for one input. Pure. */
export function buildPartCopyArgs(o: { input: string; output: string }): string[] {
  return ['-hide_banner', '-i', o.input, '-map', '0:a', '-vn', '-c:a', 'copy', o.output]
}

/**
 * ffmpeg args to make a uniform audio-only RE-ENCODED intermediate for one
 * input, normalising sample rate + channels so all intermediates match. Pure.
 */
export function buildPartEncodeArgs(o: {
  input: string
  output: string
  bitrate: Bitrate
  target: ReencodeTarget
}): string[] {
  return [
    '-hide_banner',
    '-i', o.input,
    '-map', '0:a',
    '-vn',
    '-c:a', 'aac',
    '-b:a', `${o.bitrate}k`,
    '-ar', String(o.target.sampleRate),
    '-ac', String(o.target.channels),
    o.output,
  ]
}

/**
 * ffmpeg args for the final concat-copy mux: join the uniform intermediates,
 * attach the cover (if any) and our merged chapters/metadata. Pure.
 * `coverPath` null means no cover in the output. `ownCover`: the cover is
 * one we made (resizeCoverImage), copied in as it is; otherwise (a cover
 * taken from one of the input files) it is encoded as a standard JPEG.
 */
export function buildMergeMuxArgs(o: {
  listPath: string
  coverPath: string | null
  metaPath: string
  output: string
  ownCover?: boolean
}): string[] {
  const args = ['-hide_banner', '-f', 'concat', '-safe', '0', '-i', o.listPath]
  if (o.coverPath) args.push('-i', o.coverPath)
  args.push('-i', o.metaPath)
  const metaIdx = o.coverPath ? 2 : 1
  args.push('-map', '0:a')
  if (o.coverPath) args.push('-map', '1', ...(o.ownCover ? OWN_COVER_ARGS : COVER_CODEC_ARGS), '-disposition:v', 'attached_pic')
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
  return ext === 'm4b' || ext === 'm4a' ? ext : 'm4a'
}

const TIME_RE = /time=(\d+):(\d{2}):(\d{2})\.(\d{1,2})/

/**
 * About how big the merged book will be: copied, the size of the files
 * (audio, covers and all); re-encoded, the bitrate over the whole length.
 * Pure + unit-testable.
 */
export function estimateMergedBytes(o: { reencode: boolean; inputBytes: number; totalDurationMs: number; bitrate: number }): number {
  return o.reencode ? estimateOutputBytes(o.totalDurationMs / 1000, o.bitrate) : o.inputBytes
}

/**
 * What to do instead when the merged book would be too big for the browser
 * (LIKELY_TOO_BIG_BYTES). Copied, the parts keep their bitrate, so making
 * them smaller first is the way, when 48 kbps brings the whole under the
 * limit. Pure + unit-testable.
 */
export function mergeTooBigAdvice(reencode: boolean, totalDurationMs: number): string {
  if (reencode) return 'Pick a lower bitrate, or merge fewer books into one.'
  const at48 = estimateOutputBytes(totalDurationMs / 1000, 48)
  const hours = Math.round(totalDurationMs / 3_600_000)
  if (hours < 1 || at48 > LIKELY_TOO_BIG_BYTES) return 'Merge fewer books into one.'
  return `Merge fewer books into one, or make the books smaller first with the M4B compressor: at 48 kbps these ${hours} hours come to about ${formatEstimatedSize(at48).slice(1)}.`
}

export interface MergeOptions {
  /** Input files in final (merge) order. */
  files: File[]
  /** Per-file timeline, parallel to `files`. */
  parts: MergePart[]
  metadata: ConversionMetadata
  chapterMode: MergeChapterMode
  cover: { mode: MergeCoverMode; file?: File | null }
  /** For cover mode 'keep': index of the input to lift the cover from. */
  coverSourceIndex?: number | null
  /** True when the inputs must be re-encoded to a common AAC target. */
  reencode: boolean
  bitrate: Bitrate
  target: ReencodeTarget
  /** Sum of all part durations in ms — drives the mux progress bar. */
  totalDurationMs: number
  onProgress?: (p: ConversionProgress) => void
}

/**
 * Merge several M4B/M4A files into one audiobook, offsetting each part's
 * chapters onto a continuous timeline. Compatible inputs are stream-copied
 * (fast, lossless); mismatched inputs are re-encoded to a common AAC target.
 * All in-browser; nothing is uploaded.
 */
export async function mergeM4B(opts: MergeOptions): Promise<Blob> {
  const {
    files, parts, metadata, chapterMode, cover, coverSourceIndex,
    reencode, bitrate, target, totalDurationMs, onProgress,
  } = opts
  const emit = (p: ConversionProgress) => onProgress?.(p)

  emit({ status: 'loading-ffmpeg', percent: 2, label: ffmpegLoadingLabel() })
  const ffmpeg = await loadEngine(emit, 'merge')

  const tempPaths: string[] = []
  const partBlobs: Blob[] = []
  // Where it was if it fails, for the failure count (see noteFailureStep).
  let step: FailureStep = 'cover'

  try {
    // Cover: a user replacement is resized up front; a kept cover is extracted
    // from its source input inside the loop below (the input is written there).
    let coverPath: string | null = null
    if (cover.mode === 'replace' && cover.file) {
      const resized = await resizeCoverImage(cover.file)
      await ffmpeg.writeFile(COVER_PATH, new Uint8Array(await resized.arrayBuffer()))
      coverPath = COVER_PATH
      tempPaths.push(COVER_PATH)
    }

    // Per-file intermediates: mount each input, make its part, and hand the
    // part to the browser as a Blob, so neither stays in this page's memory.
    // Each counts for its length. Only encoding gives a time left: copying is
    // the short half of the work (5 s for two books of 550 MB, then 9 to join).
    const lengths = encodeWeights(parts.map((p) => p.durationMs))
    const totalLength = lengths.reduce((a, b) => a + b, 0)
    let doneLength = 0
    for (let i = 0; i < files.length; i++) {
      const inputName = `in_${i}.${fileExtension(files[i].name)}`
      const inputPath = `${INPUT_DIR}/${inputName}`
      step = 'reading'
      await mountBlobs(ffmpeg, INPUT_DIR, [{ name: inputName, data: files[i] }])

      if (cover.mode === 'keep' && coverSourceIndex === i && coverPath === null) {
        try {
          await ffmpeg.exec(['-hide_banner', '-i', inputPath, '-an', '-map', '0:v', '-c', 'copy', COVER_PATH])
          coverPath = COVER_PATH
          tempPaths.push(COVER_PATH)
        } catch {
          coverPath = null
        }
      }

      const out = partName(i)
      const report = (share: number) => {
        const fraction = (doneLength + share * lengths[i]) / totalLength
        emit({
          status: reencode ? 'encoding' : 'concatenating',
          percent: 6 + Math.round(fraction * 78),
          label: reencode
            ? `Re-encoding part ${i + 1} of ${files.length}…`
            : `Preparing part ${i + 1} of ${files.length}…`,
          fraction: reencode ? fraction : undefined,
        })
      }
      report(0)
      tempPaths.push(out)
      const stopWatching = watchProgress(ffmpeg, report)
      step = reencode ? 'encoding' : 'copying'
      try {
        await runFFmpeg(
          ffmpeg,
          reencode
            ? buildPartEncodeArgs({ input: inputPath, output: out, bitrate, target })
            : buildPartCopyArgs({ input: inputPath, output: out }),
        )
      } finally {
        stopWatching()
      }
      step = 'reading_output'
      partBlobs.push(await takeBlob(ffmpeg, out))
      doneLength += lengths[i]
    }
    step = 'joining'
    await unmount(ffmpeg, INPUT_DIR)
    await mountBlobs(ffmpeg, PARTS_DIR, partBlobs.map((data, i) => ({ name: partName(i), data })))

    await ffmpeg.writeFile(
      LIST_PATH,
      new TextEncoder().encode(buildConcatList(partBlobs.map((_, i) => `${PARTS_DIR}/${partName(i)}`))),
    )
    tempPaths.push(LIST_PATH)
    await ffmpeg.writeFile(META_PATH, new TextEncoder().encode(buildMergeMetadata(metadata, parts, { chapterMode })))
    tempPaths.push(META_PATH)

    emit({ status: 'muxing', percent: 86, label: 'Joining into one audiobook…' })
    const onLog = ({ message }: { message: string }) => {
      if (totalDurationMs <= 0) return
      const m = message.match(TIME_RE)
      if (!m) return
      const elapsedMs =
        ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 100 + Number(m[4].padEnd(2, '0'))) * 10
      emit({
        status: 'muxing',
        percent: Math.min(99, 86 + Math.round(Math.max(0, Math.min(1, elapsedMs / totalDurationMs)) * 13)),
        label: 'Joining into one audiobook…',
      })
    }
    tempPaths.push(OUTPUT_PATH)
    ffmpeg.on('log', onLog)
    try {
      await runFFmpeg(
        ffmpeg,
        buildMergeMuxArgs({ listPath: LIST_PATH, coverPath, metaPath: META_PATH, output: OUTPUT_PATH, ownCover: cover.mode === 'replace' }),
      )
    } finally {
      ffmpeg.off('log', onLog)
    }
    await unmount(ffmpeg, PARTS_DIR)
    // The parts are done with: let the browser free them before the finished
    // book is read out (as compress.ts does).
    partBlobs.length = 0

    step = 'reading_output'
    const blob = await takeBlob(ffmpeg, OUTPUT_PATH)
    emit({ status: 'done', percent: 100, label: 'Done.' })
    return blob
  } catch (err) {
    const failure = noteFailureStep(err, step)
    console.error('mp3tom4b merge failed:', failure)
    const expectedBytes = estimateMergedBytes({
      reencode,
      inputBytes: files.reduce((sum, f) => sum + f.size, 0),
      totalDurationMs,
      bitrate,
    })
    const tooBig = { bytes: expectedBytes, advice: mergeTooBigAdvice(reencode, totalDurationMs) }
    emit({ status: 'error', percent: 0, label: humanizeFfmpegError(failure, { wholeBook: true, tooBig }) })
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
