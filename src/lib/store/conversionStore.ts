'use client'

import { orderBy } from 'natural-orderby'
import { create } from 'zustand'
import { DEFAULT_BITRATE, suggestBitrate } from '@/lib/audio/bitrate'
import type { CueSheet } from '@/lib/audio/cue'
import { withTitles, type PlacedFile } from '@/lib/audio/ownChapters'
import { terminateFFmpeg } from '@/lib/ffmpeg/client'
import type {
  AudioFile,
  Bitrate,
  ChapterMode,
  ConversionMetadata,
  ConversionProgress,
  CoverSource,
  DuplicateNotice,
  ExtractedMetadata,
  MetadataSource,
  ShortChapter,
  SortDirection,
} from '@/types'
import { EMPTY_METADATA } from '@/types'

function sortFilesNatural(files: AudioFile[], direction: 'asc' | 'desc'): AudioFile[] {
  return orderBy(files, [(f) => f.file.name], [direction])
}

/** Same files in the same order. */
function sameOrder(a: AudioFile[], b: AudioFile[]): boolean {
  return a.length === b.length && a.every((f, i) => f.id === b[i].id)
}

/**
 * What an encoded M4B depends on: which files, in which order, at which
 * bitrate, mono or not. While this stays the same, chapters, tags and the
 * cover can be put on the last M4B without encoding again (see LastBuild).
 */
export function buildKey(files: Pick<AudioFile, 'id'>[], bitrate: Bitrate, mono: boolean): string {
  return `${files.map((f) => f.id).join('|')}@${bitrate}${mono ? ' mono' : ''}`
}

/**
 * The last M4B the converter made. Editing a title, a tag or the cover used
 * to throw the result away and start the whole encode again; with this the
 * change goes onto the M4B in a quick remux (no re-encode). It is dropped as
 * soon as the files, their order or the encoding change, so a big book doesn't
 * stay in memory for an encode that can't use it.
 */
export interface LastBuild {
  blob: Blob
  key: string
  /** Where each file went in that M4B, and the M4B's length. */
  placed: PlacedFile[]
  durationMs: number
  /** The cover it carries: the exact File, so a new pick is told apart. */
  cover: File | null
}

let duplicateTimeout: ReturnType<typeof setTimeout> | null = null
let flashTimeout: ReturnType<typeof setTimeout> | null = null

// The conversion in progress. Kept here, not in the Convert button: that is gone
// once another page is opened, while the conversion goes on. The new button on
// the way back didn't know it, so Cancel there ended in "Conversion failed".
let currentRun: AbortController | null = null

type MetadataField = keyof ConversionMetadata
type TouchedMap = Partial<Record<MetadataField, true>>
type VerifiedMap = Partial<Record<MetadataField, MetadataSource>>

export interface ConversionStore {
  // Files
  files: AudioFile[]
  addFiles: (files: AudioFile[]) => void
  removeFile: (id: string) => void
  /** Flag files changed, moved or deleted on disk since they were added (unreadableNow). */
  markChangedOnDisk: (ids: string[]) => void
  reorderFiles: (activeId: string, overId: string) => void
  sortDirection: SortDirection
  /** Set the sort direction. 'asc' or 'desc' immediately re-sort the list. */
  setSortDirection: (direction: 'asc' | 'desc') => void
  updateChapterTitle: (id: string, title: string) => void
  /** Several chapter titles at once (pasted, replaced, numbered), by the ids of bookChapters. */
  setChapterTitles: (titles: Record<string, string>) => void
  /** What a file with chapters inside becomes: those chapters, or one. */
  chapterMode: ChapterMode
  setChapterMode: (mode: ChapterMode) => void

  // Duplicate-detection feedback
  duplicateNotice: DuplicateNotice | null
  setDuplicateNotice: (notice: DuplicateNotice | null) => void
  /** IDs of existing files to briefly highlight (e.g. duplicate matches) */
  flashingIds: ReadonlySet<string>
  flashFiles: (ids: string[]) => void

  // Metadata
  metadata: ConversionMetadata
  /** User-driven metadata edit. Marks fields as touched so auto-fill won't overwrite them. */
  setMetadata: (patch: Partial<ConversionMetadata>) => void
  /** Per-field user-touched flags */
  userTouched: TouchedMap
  /** Per-field flag set when the value came from a verified online source (iTunes / Open Library). */
  verifiedFields: VerifiedMap
  /** Apply user-selected metadata from an external source. Marks each patched field with `source`. */
  applyVerifiedMetadata: (patch: Partial<ConversionMetadata>, source: MetadataSource) => void

  // Cover
  coverFile: File | null
  coverSource: CoverSource
  /** User-driven cover upload. Always wins over auto-detected. */
  setCoverFile: (file: File | null) => void
  /** Cover set automatically by the unified drop zone (image dropped alongside audio). */
  setCoverFileDrop: (file: File) => void

  // Auto-fill from extracted metadata (applies only to untouched fields / non-user cover)
  applyAutoMetadata: (extracted: ExtractedMetadata) => void

  // Bitrate
  bitrate: Bitrate
  /** True once the user has explicitly chosen a bitrate. Smart suggestions only run before this flips. */
  bitrateUserTouched: boolean
  setBitrate: (bitrate: Bitrate) => void
  /** Apply the smart-bitrate rule based on the current files and genre. No-op if user has touched bitrate. */
  applySmartBitrate: () => void
  /** Mix left and right into one channel. */
  mono: boolean
  setMono: (mono: boolean) => void

  /** True once the user has clicked Convert at least once. Surfaces form errors
   *  that were hidden until the first submit attempt. Resets with `reset()`. */
  submitAttempted: boolean
  setSubmitAttempted: (v: boolean) => void

  // Conversion state
  progress: ConversionProgress
  setProgress: (progress: ConversionProgress) => void
  outputBlob: Blob | null
  /**
   * `madeWith`: the details the M4B was made with, when anything in it was
   * changed on the page while it was being made (see outputMadeWith).
   */
  setOutputBlob: (blob: Blob | null, madeWith?: ConversionMetadata | null) => void
  /**
   * Set when the M4B lacks a change made during the run: it keeps the name it
   * was made with, and the card says so. A change made later takes the M4B off
   * the page.
   */
  outputMadeWith: ConversionMetadata | null
  lastBuild: LastBuild | null
  setLastBuild: (build: LastBuild | null) => void
  /** Chapters that came out much shorter than their files (see convert.ts). */
  shortChapters: ShortChapter[]
  setShortChapters: (short: ShortChapter[]) => void
  /** The last M4B's bitrate when its AAC files were joined as they are, else null. */
  keptKbps: number | null
  setKeptKbps: (kbps: number | null) => void
  /** Call it as a conversion starts: the signal says when that one, and no later one, was cancelled. */
  startConversion: () => AbortSignal
  /** Cancel a running conversion. Files and metadata are preserved for retry. */
  cancelConversion: () => void

  /** A cue sheet dropped with a single audio file: its chapters, for Add chapters. */
  cue: { file: File; sheet: CueSheet } | null
  setCue: (cue: { file: File; sheet: CueSheet } | null) => void

  // Reset
  reset: () => void
}

// The year is left blank on purpose: auto-filling the current year would
// stamp e.g. a 1937 book with a 2026 release date. Empty means no `date`
// atom is written.
const defaultMetadata: ConversionMetadata = { ...EMPTY_METADATA }

const defaultProgress: ConversionProgress = {
  status: 'idle',
  percent: 0,
  label: '',
}

export const useConversionStore = create<ConversionStore>((set) => ({
  files: [],
  sortDirection: 'asc',
  addFiles: (incoming) =>
    set((state) => {
      const merged = [...state.files, ...incoming]
      // Custom order is sticky: new drops append to the end without re-sorting.
      if (state.sortDirection === 'custom') return { files: merged, outputBlob: null, lastBuild: null }
      return { files: sortFilesNatural(merged, state.sortDirection), outputBlob: null, lastBuild: null }
    }),
  removeFile: (id) =>
    set((state) => {
      const files = state.files.filter((f) => f.id !== id)
      // A cue sheet belongs to the file it came with; with no files left it goes too.
      return { files, outputBlob: null, lastBuild: null, cue: files.length > 0 ? state.cue : null }
    }),
  markChangedOnDisk: (ids) =>
    set((state) => {
      if (ids.length === 0) return {}
      const gone = new Set(ids)
      return { files: state.files.map((f) => (gone.has(f.id) ? { ...f, unreadable: true, changedOnDisk: true } : f)) }
    }),
  reorderFiles: (activeId, overId) =>
    set((state) => {
      const files = [...state.files]
      const from = files.findIndex((f) => f.id === activeId)
      const to = files.findIndex((f) => f.id === overId)
      if (from === -1 || to === -1) return {}
      const [moved] = files.splice(from, 1)
      files.splice(to, 0, moved)
      return { files, sortDirection: 'custom', outputBlob: null, lastBuild: null }
    }),
  setSortDirection: (direction) =>
    set((state) => {
      const files = sortFilesNatural(state.files, direction)
      // A new order is a new book: the M4B made in the old one no longer
      // matches (it used to stay on the page, ready to download).
      if (sameOrder(files, state.files)) return { files, sortDirection: direction }
      return { files, sortDirection: direction, outputBlob: null, lastBuild: null }
    }),
  updateChapterTitle: (id, title) =>
    set((state) => ({
      files: state.files.map((f) => (f.id === id ? { ...f, chapterTitle: title } : f)),
      outputBlob: null,
    })),
  setChapterTitles: (titles) =>
    set((state) => {
      const files = state.files.map((f) => withTitles(f, titles))
      return files.some((f, i) => f !== state.files[i]) ? { files, outputBlob: null } : {}
    }),
  chapterMode: 'keep',
  // The audio stays the same, so the last M4B can still be updated.
  setChapterMode: (mode) => set((state) => (mode === state.chapterMode ? {} : { chapterMode: mode, outputBlob: null })),

  metadata: defaultMetadata,
  userTouched: {},
  verifiedFields: {},
  setMetadata: (patch) =>
    set((state) => {
      const touched: TouchedMap = { ...state.userTouched }
      const verified: VerifiedMap = { ...state.verifiedFields }
      for (const key of Object.keys(patch) as MetadataField[]) {
        touched[key] = true
        // A user edit clears the "from <source>" badge for that field.
        delete verified[key]
      }
      return {
        metadata: { ...state.metadata, ...patch },
        userTouched: touched,
        verifiedFields: verified,
        outputBlob: null,
      }
    }),
  applyVerifiedMetadata: (patch: Partial<ConversionMetadata>, source: MetadataSource) =>
    set((state) => {
      const verified: VerifiedMap = { ...state.verifiedFields }
      for (const key of Object.keys(patch) as MetadataField[]) {
        verified[key] = source
      }
      return { metadata: { ...state.metadata, ...patch }, verifiedFields: verified, outputBlob: null }
    }),

  coverFile: null,
  coverSource: null,
  setCoverFile: (file) => set({ coverFile: file, coverSource: file ? 'user' : null, outputBlob: null }),
  setCoverFileDrop: (file) => set({ coverFile: file, coverSource: 'drop', outputBlob: null }),

  applyAutoMetadata: (extracted) =>
    set((state) => {
      const patch: Partial<ConversionMetadata> = {}
      const fields: MetadataField[] = ['title', 'author', 'narrator', 'year', 'genre', 'description', 'series', 'seriesPart']
      for (const field of fields) {
        if (state.userTouched[field]) continue
        if (state.verifiedFields[field]) continue
        const value = extracted[field as keyof ExtractedMetadata]
        if (value === undefined || value === null || value === '') continue
        patch[field] = value as never
      }

      const next: Partial<ConversionStore> = {}
      if (Object.keys(patch).length > 0) {
        next.metadata = { ...state.metadata, ...patch }
      }
      // A cover the user picked or dropped beats the one embedded in the audio.
      if (extracted.coverFile && (state.coverSource === null || state.coverSource === 'auto')) {
        next.coverFile = extracted.coverFile
        next.coverSource = 'auto'
      }
      return next
    }),

  duplicateNotice: null,
  setDuplicateNotice: (notice) => {
    if (duplicateTimeout) {
      clearTimeout(duplicateTimeout)
      duplicateTimeout = null
    }
    set({ duplicateNotice: notice })
    if (notice) {
      duplicateTimeout = setTimeout(() => {
        useConversionStore.setState({ duplicateNotice: null })
        duplicateTimeout = null
      }, 6000)
    }
  },

  flashingIds: new Set<string>(),
  flashFiles: (ids) => {
    if (flashTimeout) clearTimeout(flashTimeout)
    set({ flashingIds: new Set(ids) })
    flashTimeout = setTimeout(() => {
      useConversionStore.setState({ flashingIds: new Set() })
      flashTimeout = null
    }, 1100)
  },

  bitrate: DEFAULT_BITRATE,
  bitrateUserTouched: false,
  setBitrate: (bitrate) =>
    set((state) =>
      bitrate === state.bitrate
        ? { bitrateUserTouched: true }
        : { bitrate, bitrateUserTouched: true, outputBlob: null, lastBuild: null },
    ),
  applySmartBitrate: () =>
    set((state) => {
      if (state.bitrateUserTouched) return {}
      // Files that can't be used have to go before converting: they don't count.
      const files = state.files.filter((f) => !f.unreadable)
      const next = suggestBitrate({ files, genre: state.metadata.genre })
      if (next === state.bitrate) return {}
      return { bitrate: next, outputBlob: null, lastBuild: null }
    }),
  mono: false,
  setMono: (mono) => set((state) => (mono === state.mono ? {} : { mono, outputBlob: null, lastBuild: null })),

  submitAttempted: false,
  setSubmitAttempted: (v) => set({ submitAttempted: v }),

  progress: defaultProgress,
  setProgress: (progress) => set({ progress }),
  outputBlob: null,
  setOutputBlob: (blob, madeWith = null) => set({ outputBlob: blob, outputMadeWith: madeWith }),
  outputMadeWith: null,
  lastBuild: null,
  setLastBuild: (build) => set({ lastBuild: build }),
  shortChapters: [],
  setShortChapters: (short) => set({ shortChapters: short }),
  keptKbps: null,
  setKeptKbps: (kbps) => set({ keptKbps: kbps }),

  startConversion: () => {
    currentRun = new AbortController()
    return currentRun.signal
  },
  cancelConversion: () => {
    // First, so the run knows why its engine stops.
    currentRun?.abort()
    terminateFFmpeg()
    set({
      progress: { status: 'idle', percent: 0, label: '' },
    })
  },

  cue: null,
  setCue: (cue) => set({ cue }),

  reset: () => {
    if (duplicateTimeout) {
      clearTimeout(duplicateTimeout)
      duplicateTimeout = null
    }
    if (flashTimeout) {
      clearTimeout(flashTimeout)
      flashTimeout = null
    }
    set({
      files: [],
      sortDirection: 'asc',
      chapterMode: 'keep',
      metadata: defaultMetadata,
      userTouched: {},
      verifiedFields: {},
      coverFile: null,
      coverSource: null,
      bitrate: DEFAULT_BITRATE,
      bitrateUserTouched: false,
      mono: false,
      submitAttempted: false,
      progress: defaultProgress,
      outputBlob: null,
      outputMadeWith: null,
      lastBuild: null,
      shortChapters: [],
      keptKbps: null,
      duplicateNotice: null,
      flashingIds: new Set(),
      cue: null,
    })
  },
}))
