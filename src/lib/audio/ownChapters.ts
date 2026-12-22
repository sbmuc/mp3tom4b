/**
 * The chapters a file already has inside it (a podcast with chapter marks, a
 * book saved as one MP3 or M4A), and the book's chapters with them. The
 * converter used to make one chapter of every file, and dropped these without
 * a word. Only the readers touch a file; the rest is pure.
 */

import type { IAudioMetadata } from 'music-metadata'
import type { AudioFile, ChapterMode, OwnChapter } from '@/types'
import { parseChapterList } from './chapterList'
import { readMp4Chapters, type Chapter } from './mp4Chapters'

/** True when the file starts like an MP4 (`ftyp` box): M4B, M4A, MP4. */
export async function isMp4(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(4, 8).arrayBuffer())
  return new TextDecoder().decode(head) === 'ftyp'
}

/** CHAPTER001=0:00:00.000 / CHAPTER001NAME=… tags, as Opus and FLAC files have them. */
function vorbisChapters(native: IAudioMetadata['native']): Chapter[] {
  const lines = (native?.vorbis ?? [])
    .filter((t) => /^CHAPTER\d+(NAME)?$/i.test(t.id) && typeof t.value === 'string')
    .map((t) => `${t.id}=${String(t.value).replace(/\s+/g, ' ')}`)
  const list = parseChapterList(lines.join('\n'))
  return list.kind === 'timed' ? list.chapters.map((c) => ({ title: c.title, startSec: c.startMs / 1000 })) : []
}

/**
 * Every chapter marked inside a file, in the order of their start. `tags` is
 * what music-metadata read: it has an MP3's (ID3 `CHAP` frames) and the
 * Vorbis comments of an Opus or FLAC file. An MP4's come from our own reader
 * (see mp4Chapters.ts).
 */
export async function chaptersInFile(file: Blob, tags: Pick<IAudioMetadata, 'format' | 'native'> | null): Promise<Chapter[]> {
  if (await isMp4(file).catch(() => false)) return readMp4Chapters(file)
  const id3 = (tags?.format.chapters ?? [])
    .map((c) => ({ title: c.title.trim(), startSec: c.start }))
    .filter((c) => Number.isFinite(c.startSec))
  const found = id3.length > 0 || !tags ? id3 : vorbisChapters(tags.native)
  return found.sort((a, b) => a.startSec - b.startSec)
}

/** Closer together than this, or to the end of the file, isn't a chapter. */
const MIN_CHAPTER_MS = 1000

/**
 * The chapters to keep from a file: the first one from the start of the file,
 * so nothing before it is left without a chapter, and none within a second of
 * the one before or of the end (two levels of marks at the same moment, or an
 * end mark). Undefined with fewer than two: the file is one chapter then.
 */
export function usableChapters(chapters: Chapter[], durationMs?: number): OwnChapter[] | undefined {
  const kept: OwnChapter[] = []
  for (const { title, startSec } of [...chapters].sort((a, b) => a.startSec - b.startSec)) {
    const startMs = kept.length === 0 ? 0 : Math.round(startSec * 1000)
    if (kept.length > 0 && startMs < kept[kept.length - 1].startMs + MIN_CHAPTER_MS) continue
    if (durationMs !== undefined && startMs > 0 && startMs > durationMs - MIN_CHAPTER_MS) break
    kept.push({ startMs, title: title.trim() })
  }
  return kept.length > 1 ? kept : undefined
}

// ---- the book's chapters ---------------------------------------------------

/** One chapter of the book: a whole file, or one of the chapters inside it. */
export interface BookChapter {
  /** The file's id, with "#" and a number for a chapter inside it. */
  id: string
  /** Which file, counted from 0. */
  file: number
  /** Which of the chapters inside that file; null for the whole file. */
  own: number | null
  /** Where it starts in its file (ms). */
  startMs: number
  /** As typed, so it can be blank. */
  title: string
}

/** The chapters inside a file when the book keeps them, else null. */
export function keptChapters(file: Pick<AudioFile, 'ownChapters'>, mode: ChapterMode): OwnChapter[] | null {
  return mode === 'keep' && file.ownChapters ? file.ownChapters : null
}

const ownId = (fileId: string, own: number) => `${fileId}#${own}`

/** The book's chapters in order. */
export function bookChapters(
  files: Array<Pick<AudioFile, 'id' | 'chapterTitle' | 'ownChapters'>>,
  mode: ChapterMode,
): BookChapter[] {
  return files.flatMap((f, file): BookChapter[] => {
    const own = keptChapters(f, mode)
    if (!own) return [{ id: f.id, file, own: null, startMs: 0, title: f.chapterTitle }]
    return own.map((c, k) => ({ id: ownId(f.id, k), file, own: k, startMs: c.startMs, title: c.title }))
  })
}

/** A file with new titles, by the ids of bookChapters; the same object when none is for it. */
export function withTitles(file: AudioFile, titles: Record<string, string>): AudioFile {
  const chapterTitle = titles[file.id] ?? file.chapterTitle
  const ownChapters = file.ownChapters?.map((c, k) => {
    const title = titles[ownId(file.id, k)] ?? c.title
    return title === c.title ? c : { ...c, title }
  })
  const same = chapterTitle === file.chapterTitle && (ownChapters ?? []).every((c, k) => c === file.ownChapters?.[k])
  return same ? file : { ...file, chapterTitle, ownChapters }
}

/** Where a file's audio went in the M4B. */
export interface PlacedFile {
  /** Where it starts, and how long it is there (ms). */
  startMs: number
  lengthMs: number
  /** Where the chapters inside it start in the M4B (ms), kept or not. */
  ownStartsMs: number[]
}

/**
 * The chapters as they go into the M4B. A blank title becomes "Chapter N". A
 * chapter inside a file that starts past the audio that could be read is left
 * out: a damaged file comes out shorter than it says it is.
 */
export function placedChapters(
  files: Array<Pick<AudioFile, 'id' | 'chapterTitle' | 'ownChapters'>>,
  mode: ChapterMode,
  placed: PlacedFile[],
): Array<{ title: string; startMs: number }> {
  const chapters: Array<{ title: string; startMs: number }> = []
  for (const { file, own, title } of bookChapters(files, mode)) {
    const { startMs: fileStartMs, lengthMs, ownStartsMs } = placed[file]
    const startMs = own === null ? fileStartMs : ownStartsMs[own]
    // The first one always counts: it stands for the file.
    if (own !== null && own > 0) {
      const pastTheEnd = startMs >= fileStartMs + lengthMs
      if (pastTheEnd || startMs <= chapters[chapters.length - 1].startMs) continue
    }
    chapters.push({ title: title.trim() || `Chapter ${chapters.length + 1}`, startMs })
  }
  return chapters
}
