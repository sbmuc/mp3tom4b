export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac' | 'ogg' | 'opus'

export type Genre = 'Audiobook' | 'Podcast' | 'Lecture' | 'Other'

export type Bitrate = 32 | 48 | 64 | 96 | 128 | 192 | 256

/** A chapter inside a file, as the file itself marks it (see ownChapters.ts). */
export interface OwnChapter {
  /** Where it starts, in ms from the start of the file; the first one at 0. */
  startMs: number
  /** Can be blank: some files only mark the times. */
  title: string
}

/** What a file with chapters inside becomes: those chapters, or one like any other file. */
export type ChapterMode = 'keep' | 'perFile'

export interface AudioFile {
  id: string
  file: File
  chapterTitle: string
  /** The chapters inside the file, when it has two or more. */
  ownChapters?: OwnChapter[]
  /** Duration in seconds — populated after probing */
  duration: number | null
  /** Per-file `common.album` tag, captured at drop time. Used for mixed-album detection. */
  embeddedAlbum?: string
  /** Initial chapter title at drop time (filename-derived or embedded). Used as the "reset" target for inline edits. */
  originalChapterTitle: string
  /** Source bitrate in kbps, parsed from container header at drop time. */
  sourceBitrateKbps?: number
  /** Whether the source codec is lossless (FLAC, WAV/PCM, etc.). */
  sourceLossless?: boolean
  /** Source sample rate in Hz, from the container header at drop time. */
  sourceSampleRate?: number
  /** Source channel count at drop time. 1 is certain; some mono AAC in an MP4 still says 2 (see aacConfig.ts). */
  sourceChannels?: number
  /** Source codec as music-metadata names it ("MPEG-4/AAC", "ALAC", "MPEG 1 Layer 3", …). */
  sourceCodec?: string
  /**
   * Set when neither the tags nor the browser could decode the file at drop
   * time. Such a file would fail mid-conversion, so the row is flagged and
   * converting is blocked until it's removed.
   */
  unreadable?: boolean
  /**
   * Set with `unreadable` when the file was read fine at drop time but not
   * when converting started or failed: it was changed, moved or deleted on
   * disk since, so adding it again fixes it.
   */
  changedOnDisk?: boolean
  /** Set with `unreadable` for an MP3 without sound, whatever length its header promises (see mp3Length.ts). */
  noSound?: boolean
}

export interface ConversionMetadata {
  title: string
  author: string
  narrator: string
  /** A year (1937) or a release date (1937-09-21); '' for none. */
  year: string
  genre: Genre
  /** What the book is about; '' for none. Written as the description tags. */
  description: string
  /** The series the book belongs to; '' for none. */
  series: string
  /** Its number in that series ("3", "1.5"); '' for none. */
  seriesPart: string
  /** The disc number ("2", or "2/3"); '' for none. See discTag. */
  disc: string
}

/** Every field empty, the genre an audiobook: a new book's details. */
export const EMPTY_METADATA: Readonly<ConversionMetadata> = {
  title: '',
  author: '',
  narrator: '',
  year: '',
  genre: 'Audiobook',
  description: '',
  series: '',
  seriesPart: '',
  disc: '',
}

export type ConversionStatus =
  | 'idle'
  | 'loading-ffmpeg'
  | 'probing'
  | 'encoding'
  | 'concatenating'
  | 'muxing'
  | 'done'
  | 'error'

export interface ExtractedMetadata {
  title?: string
  author?: string
  narrator?: string
  year?: string
  genre?: Genre
  description?: string
  series?: string
  seriesPart?: string
  disc?: string
  /** Per-file embedded title — used for chapter title when present */
  chapterTitle?: string
  /** The chapters inside the file, when it has two or more */
  ownChapters?: OwnChapter[]
  /** Embedded cover art as a File (already wrapped from picture data) */
  coverFile?: File
  /** Duration in milliseconds, parsed from the container's format header */
  durationMs?: number
  /** An MP3 without sound; it has no `durationMs` then (see mp3Length.ts) */
  noSound?: boolean
  /** Source bitrate in kbps, parsed from the format header */
  sourceBitrateKbps?: number
  /** Whether the source codec is lossless */
  sourceLossless?: boolean
  /** Source sample rate in Hz */
  sourceSampleRate?: number
  /** Source channel count (see AudioFile.sourceChannels) */
  sourceChannels?: number
  /** Source codec name */
  sourceCodec?: string
}

export interface DuplicateNotice {
  fileNames: string[]
}

export type CoverSource = 'user' | 'auto' | 'drop' | null

/** Where a verified metadata value came from. Used for "from X" badges. */
export type MetadataSource = 'itunes' | 'openlibrary'

export type SortDirection = 'asc' | 'desc' | 'custom'

export interface ConversionProgress {
  status: ConversionStatus
  /** 0–100 */
  percent: number
  /** Human-readable step label */
  label: string
  /**
   * Share of the tool's long step done (0–1), finer than `percent`, weighed by
   * audio length. The time left is projected from it (useEta), so only the
   * step that takes nearly all the time sets it.
   */
  fraction?: number
  /** Time left for that step (ms) when the step can tell better than its pace alone. */
  remainingMs?: number
}

/**
 * A chapter whose audio came out much shorter than its file claims: part of
 * the file couldn't be decoded (damaged), and ffmpeg skipped it without
 * failing. Shown on the result so it isn't missed.
 */
export interface ShortChapter {
  title: string
  /** The file's length from its tags or the browser (seconds). */
  expectedSec: number
  /** What was decoded and encoded (seconds). */
  gotSec: number
}
