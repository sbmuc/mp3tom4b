'use client'

import type { ConversionMetadata, ConversionProgress } from '@/types'
import { ffmpegLoadingLabel } from './client'
import { loadEngine } from './engine'
import { OWN_COVER_ARGS } from './cover'
import { humanizeFfmpegError, noteFailureStep, type FailureStep } from './errors'
import { mountBlobs, ownedBytes, takeBlob, unmount } from './files'
import { buildFFMetadata, buildGlobalMetadata, otherTagLines } from './chapters'
import type { ChapterMark } from './types'
import { resizeCoverImage } from '@/lib/image/resize'
import { runFFmpeg } from './run'

const OUTPUT_PATH = 'edit_out.m4b'
const META_PATH = 'edit_meta.ffmeta'
const DUMP_PATH = 'edit_source.ffmeta'
// The source is mounted, not copied in (see files.ts).
const INPUT_DIR = '/mnt_edit_in'
const COVER_PATH = 'edit_cover.jpg'

export interface EditChapter {
  startMs: number
  title: string
}

export type CoverMode = 'keep' | 'replace' | 'remove'

/**
 * Build an ffmetadata file (global tags + [CHAPTER] blocks) from the edited
 * chapters + metadata, plus `otherTags`: lines of the file's own tags to keep
 * as they are (see otherTagLines). Chapters are sorted by start; each END is
 * the next chapter's start (or the file duration for the last). Pure +
 * unit-testable.
 */
export function buildEditMetadata(
  metadata: ConversionMetadata,
  chapters: EditChapter[],
  durationMs: number,
  otherTags: string[] = [],
): string {
  const global: string[] = [';FFMETADATA1', ...buildGlobalMetadata(metadata), ...otherTags]

  const sorted = [...chapters].sort((a, b) => a.startMs - b.startMs)
  const marks: ChapterMark[] = sorted.map((c, i) => ({
    title: c.title.trim() || `Chapter ${i + 1}`,
    startMs: c.startMs,
    endMs: i < sorted.length - 1 ? sorted[i + 1].startMs : durationMs,
  }))

  const chapterBody = buildFFMetadata(marks).replace(/^;FFMETADATA1\n/, '')
  return `${global.join('\n')}\n${chapterBody}`
}

/**
 * ffmpeg args for the edit remux — audio (and optionally the cover) are stream-
 * copied; only chapters/metadata/cover change. `-map_chapters` is explicit so our
 * edited chapters override the source's originals. Pure + unit-testable.
 */
export function buildEditMuxArgs(o: {
  input: string
  coverMode: CoverMode
  coverPath: string
  metaPath: string
  output: string
}): string[] {
  const args = ['-hide_banner', '-i', o.input]
  if (o.coverMode === 'replace') args.push('-i', o.coverPath)
  args.push('-i', o.metaPath)

  const metaIdx = o.coverMode === 'replace' ? 2 : 1
  args.push('-map', '0:a')
  if (o.coverMode === 'keep') {
    args.push('-map', '0:v?', '-c', 'copy', '-disposition:v', 'attached_pic')
  } else if (o.coverMode === 'replace') {
    args.push('-map', '1', '-c:a', 'copy', ...OWN_COVER_ARGS, '-disposition:v', 'attached_pic')
  } else {
    // remove: audio only
    args.push('-c:a', 'copy')
  }
  args.push(
    '-map_metadata', String(metaIdx),
    '-map_chapters', String(metaIdx),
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

const TIME_RE = /time=(\d+):(\d{2}):(\d{2})\.(\d{1,2})/

export interface EditOptions {
  file: File
  chapters: EditChapter[]
  metadata: ConversionMetadata
  cover: { mode: CoverMode; file?: File | null }
  durationMs: number
  onProgress?: (p: ConversionProgress) => void
}

/**
 * The input's tags that the details form doesn't set, from an ffmetadata dump
 * of it (a header read, quick). None when the dump fails: then only the
 * form's tags are written, as before. Used by the editor and by Add chapters
 * for an M4B.
 */
export async function readOtherTags(ffmpeg: Awaited<ReturnType<typeof loadEngine>>, inputPath: string): Promise<string[]> {
  try {
    await ffmpeg.exec(['-hide_banner', '-i', inputPath, '-f', 'ffmetadata', DUMP_PATH])
    const dump = new TextDecoder().decode(ownedBytes(await ffmpeg.readFile(DUMP_PATH)))
    return otherTagLines(dump)
  } catch {
    return []
  } finally {
    try {
      await ffmpeg.deleteFile(DUMP_PATH)
    } catch {
      // never written
    }
  }
}

/**
 * Apply edited chapters, metadata, and cover to an existing M4B/M4A. The audio
 * is stream-copied (no re-encode), so it's fast and lossless. All in-browser.
 */
export async function editM4B(opts: EditOptions): Promise<Blob> {
  const { file, chapters, metadata, cover, durationMs, onProgress } = opts
  const emit = (p: ConversionProgress) => onProgress?.(p)

  emit({ status: 'loading-ffmpeg', percent: 2, label: ffmpegLoadingLabel() })
  const ffmpeg = await loadEngine(emit, 'edit')

  const inputName = `edit_in.${fileExtension(file.name)}`
  const inputPath = `${INPUT_DIR}/${inputName}`
  const tempPaths: string[] = []
  // Where it was if it fails, for the failure count (see noteFailureStep).
  let step: FailureStep = 'reading'

  try {
    emit({ status: 'muxing', percent: 8, label: 'Reading file…' })
    await mountBlobs(ffmpeg, INPUT_DIR, [{ name: inputName, data: file }])

    if (cover.mode === 'replace' && cover.file) {
      step = 'cover'
      const resized = await resizeCoverImage(cover.file)
      await ffmpeg.writeFile(COVER_PATH, new Uint8Array(await resized.arrayBuffer()))
      tempPaths.push(COVER_PATH)
      step = 'reading'
    }

    // The file's own tags that the form doesn't show stay as they were.
    const kept = await readOtherTags(ffmpeg, inputPath)
    await ffmpeg.writeFile(META_PATH, new TextEncoder().encode(buildEditMetadata(metadata, chapters, durationMs, kept)))
    tempPaths.push(META_PATH)

    emit({ status: 'muxing', percent: 15, label: 'Saving changes…' })
    const args = buildEditMuxArgs({
      input: inputPath,
      coverMode: cover.mode,
      coverPath: COVER_PATH,
      metaPath: META_PATH,
      output: OUTPUT_PATH,
    })

    // A stream-copy remux rarely fires the 'progress' event, so parse time= from
    // the log against the known duration.
    const onLog = ({ message }: { message: string }) => {
      if (durationMs <= 0) return
      const m = message.match(TIME_RE)
      if (!m) return
      const elapsedMs =
        ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 100 + Number(m[4].padEnd(2, '0'))) * 10
      emit({
        status: 'muxing',
        percent: Math.min(99, 15 + Math.round(Math.max(0, Math.min(1, elapsedMs / durationMs)) * 84)),
        label: 'Saving changes…',
      })
    }
    tempPaths.push(OUTPUT_PATH)
    step = 'copying'
    ffmpeg.on('log', onLog)
    try {
      await runFFmpeg(ffmpeg, args)
    } finally {
      ffmpeg.off('log', onLog)
    }
    await unmount(ffmpeg, INPUT_DIR)

    step = 'reading_output'
    const blob = await takeBlob(ffmpeg, OUTPUT_PATH)

    emit({ status: 'done', percent: 100, label: 'Done.' })
    return blob
  } catch (err) {
    const failure = noteFailureStep(err, step)
    console.error('mp3tom4b edit failed:', failure)
    emit({ status: 'error', percent: 0, label: humanizeFfmpegError(failure, { wholeBook: true }) })
    throw failure
  } finally {
    await unmount(ffmpeg, INPUT_DIR)
    for (const path of tempPaths) {
      try {
        await ffmpeg.deleteFile(path)
      } catch {
        // already taken, or the instance was terminated (cancel) — ignore
      }
    }
  }
}
