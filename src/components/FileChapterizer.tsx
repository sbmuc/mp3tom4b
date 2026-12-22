'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useDropzone } from 'react-dropzone'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileAudio,
  ImageIcon,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScanLine,
  Split,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import { trackEvent, trackFailure } from '@/lib/analytics'
import { takeChapterizerHandoff } from '@/lib/handoff'
import { decodeCueBytes, isCueFile, parseCue, type CueChapter } from '@/lib/audio/cue'
import {
  AUDIO_ACCEPT,
  AUDIO_EXTENSIONS,
  AUDIO_FORMATS_LABEL,
  AUDIO_FORMATS_TEXT,
  audioFormatOf,
  unreadableNow,
} from '@/lib/audio/validate'
import { isEngineLoadError, readFailureMessage, SOURCE_CHANGED_ADD_AGAIN } from '@/lib/ffmpeg/errors'
import { lowSourceKbps, suggestBitrate } from '@/lib/audio/bitrate'
import {
  chapterizeFile,
  chapterLengthsMs,
  proposeEqualChapters,
  type ChapterizeCoverMode,
} from '@/lib/ffmpeg/chapterize'
import {
  chaptersAtPauses,
  describeSilenceResult,
  SCAN_GAP_MS,
  scanForPauses,
  silenceDefaults,
  type PauseScan,
  type SilenceSettings,
} from '@/lib/ffmpeg/silence'
import { probeDurationMs, UNREADABLE_AUDIO } from '@/lib/ffmpeg/probe'
import { getFFmpeg, resetFFmpegAfterFailure, terminateFFmpeg } from '@/lib/ffmpeg/client'
import { useWakeLock } from '@/lib/hooks/useWakeLock'
import { useEta } from '@/lib/hooks/useEta'
import { isWorking } from '@/lib/progress'
import { extractMetadata } from '@/lib/audio/metadata'
import { readPlaybackInfo } from '@/lib/audio/playback'
import { isValidYear, YEAR_PROBLEM } from '@/lib/audio/year'
import { pickCover, IMAGE_ACCEPT, isDecodableImage } from '@/lib/image/validate'
import { formatBytes, formatDuration } from '@/lib/audio/format'
import { safeFileName } from '@/lib/format/fileName'
import { EMPTY_METADATA, type Bitrate, type ConversionMetadata, type ConversionProgress, type Genre } from '@/types'
import { timedRows } from '@/lib/audio/chapterList'
import ChapterTools from '@/components/ChapterTools'
import SeriesDescriptionFields from '@/components/SeriesDescriptionFields'
import OutputPreview from '@/components/OutputPreview'
import WhereToListen from '@/components/WhereToListen'
import ToolError from '@/components/ToolError'
import DropPrompt from '@/components/DropPrompt'
import MonoOption from '@/components/MonoOption'
import EditResultButton from '@/components/EditResultButton'
import TooLongWarning from '@/components/TooLongWarning'

// Every audio format the converter takes, plus a finished M4B.
const ACCEPTED_EXTENSIONS = [...AUDIO_EXTENSIONS, '.m4b']
const GENRES: Genre[] = ['Audiobook', 'Podcast', 'Lecture', 'Other']
const BITRATES: Bitrate[] = [32, 48, 64, 96, 128]
const idleProgress: ConversionProgress = { status: 'idle', percent: 0, label: '' }
// Said when the file can't be read any more as Create is clicked.
const FILE_CHANGED = SOURCE_CHANGED_ADD_AGAIN.charAt(0).toUpperCase() + SOURCE_CHANGED_ADD_AGAIN.slice(1)

interface Row {
  id: string
  timeStr: string
  title: string
}

function hasAcceptedExtension(name: string): boolean {
  const lower = name.toLowerCase()
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function fileBaseName(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

// Listening to a chapter starts this long before it: the pause, then the first words.
const PREVIEW_LEAD_SEC = 2

/**
 * The type to play the file as. Browsers often give an .m4b no type at all;
 * the rest keep the type the browser gave them.
 */
function previewType(file: File): string {
  if (/\.(m4b|m4a|mp4)$/i.test(file.name)) return 'audio/mp4'
  if (/\.mp3$/i.test(file.name)) return 'audio/mpeg'
  return file.type
}

function formatTimecode(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

/** Parse "H:MM:SS", "MM:SS", or plain seconds → ms, or null if invalid. */
function parseTimecode(str: string): number | null {
  const parts = str.trim().split(':').map((p) => p.trim())
  if (parts.length === 0 || parts.length > 3) return null
  if (parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return null
  const n = parts.map(Number)
  let sec: number
  if (n.length === 1) sec = n[0]
  else if (n.length === 2) sec = n[0] * 60 + n[1]
  else sec = n[0] * 3600 + n[1] * 60 + n[2]
  if (!Number.isFinite(sec) || sec < 0) return null
  return Math.round(sec * 1000)
}

const rowsFromStarts = (starts: number[]): Row[] =>
  starts.map((ms, i) => ({ id: crypto.randomUUID(), timeStr: formatTimecode(ms), title: `Chapter ${i + 1}` }))

/** What is in the rows, to see whether they changed. */
const rowsKey = (rows: Row[]) => JSON.stringify(rows.map((r) => [r.timeStr, r.title]))
/** The list a file without chapters starts with: nothing to lose. */
const NO_CHAPTERS_KEY = rowsKey(rowsFromStarts([0]))

/**
 * Rows from chapter marks (a cue sheet's tracks, the chapters a file already
 * has, or a pasted list): see timedRows for the rules.
 */
function rowsFromMarks(chapters: CueChapter[], durationMs: number): { rows: Row[]; leftOut: number } {
  const { rows, leftOut } = timedRows(chapters, durationMs)
  return { rows: rows.map((r) => ({ id: crypto.randomUUID(), ...r })), leftOut }
}

/**
 * The chapters a file already has (an M4B's, or an MP3's ID3 chapters), read
 * the way the player reads them, without the engine. Adding chapters to a
 * book that has some starts from those instead of from one chapter. Null
 * when there are fewer than two.
 */
async function ownChapters(file: File): Promise<CueChapter[] | null> {
  const { chapters } = await readPlaybackInfo(file)
  if (chapters.length < 2) return null
  return chapters.map((c) => ({ startMs: Math.round(c.startSec * 1000), title: c.title }))
}

export default function FileChapterizer() {
  const [file, setFile] = useState<File | null>(null)
  const [probing, setProbing] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)

  const [rows, setRows] = useState<Row[]>([])
  const [metadata, setMetadata] = useState<ConversionMetadata>({ ...EMPTY_METADATA })
  const [durationMs, setDurationMs] = useState(0)
  const [bitrate, setBitrate] = useState<Bitrate>(64)
  // The file's own bitrate when it is lossy at 48 kbps or less.
  const [lowSource, setLowSource] = useState<number | null>(null)
  const [mono, setMono] = useState(false)
  // What the file's audio is, for the mono option.
  const [source, setSource] = useState<{ channels?: number; sampleRate?: number }>({})

  // Generators
  const [equalValue, setEqualValue] = useState('10')
  const [equalUnit, setEqualUnit] = useState<'chapters' | 'minutes'>('chapters')
  const [chapterCount, setChapterCount] = useState('')
  const [minGapSec, setMinGapSec] = useState('')
  const [minChapterMin, setMinChapterMin] = useState('')
  // The two above follow the length of each new file until one is changed.
  const ownSettingsRef = useRef(false)
  // What the last scan found in which file, so other settings apply at once.
  const scanRef = useRef<{ file: File; scan: PauseScan } | null>(null)
  // Where the chapters in the list come from; not `found` when it's a problem.
  const [note, setNote] = useState<{ text: string; found: boolean } | null>(null)
  // The list a split or detection took the place of, for Undo.
  const [replaced, setReplaced] = useState<{ rows: Row[]; by: string } | null>(null)
  // The list as it is now, for a detection that started a minute ago.
  const rowsRef = useRef<Row[]>([])
  useEffect(() => {
    rowsRef.current = rows
  }, [rows])

  // Cover
  const [coverMode, setCoverMode] = useState<ChapterizeCoverMode>('keep')
  const [originalCoverFile, setOriginalCoverFile] = useState<File | null>(null)
  // The file has a cover, but not one the browser can decode: left out.
  const [unreadableCover, setUnreadableCover] = useState(false)
  const [replaceFile, setReplaceFile] = useState<File | null>(null)
  const [originalUrl, setOriginalUrl] = useState<string | null>(null)
  const [replaceUrl, setReplaceUrl] = useState<string | null>(null)
  const [coverError, setCoverError] = useState<string | null>(null)

  const [progress, setProgress] = useState<ConversionProgress>(idleProgress)
  const [resultBlob, setResultBlob] = useState<Blob | null>(null)
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null)
  const [downloaded, setDownloaded] = useState(false)

  // Listening to the file (see togglePreview). previewOk turns false when the
  // browser can't play the file's format.
  const previewRef = useRef<HTMLAudioElement>(null)
  const [previewOk, setPreviewOk] = useState(true)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [playedSec, setPlayedSec] = useState(0)

  const cancelledRef = useRef(false)
  // Set from the click until the run is over, so a double click can't start a
  // second run before the first has redrawn the button (two failures in the
  // same second were seen in Dec 2026).
  const startingRef = useRef(false)
  // The file in use and its length, for onDrop (made once, so it can't read
  // state): the same file added again keeps what was set for it.
  const loadedRef = useRef<{ name: string; durationMs: number } | null>(null)
  const [addedAgain, setAddedAgain] = useState(false)
  const isBusy = isWorking(progress.status)
  // The silence scan reports as 'probing'; everything else busy is the conversion.
  const isDetecting = progress.status === 'probing'
  const isEncoding = isBusy && !isDetecting

  useWakeLock(isBusy)
  const eta = useEta(progress.percent / 100, isBusy)

  useEffect(() => {
    if (!isBusy) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isBusy])

  useEffect(() => {
    if (!originalCoverFile) {
      setOriginalUrl(null)
      return
    }
    const url = URL.createObjectURL(originalCoverFile)
    setOriginalUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [originalCoverFile])

  useEffect(() => {
    if (!replaceFile) {
      setReplaceUrl(null)
      return
    }
    const url = URL.createObjectURL(replaceFile)
    setReplaceUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [replaceFile])

  useEffect(() => {
    if (!resultBlob) {
      setDownloadUrl(null)
      setDownloaded(false)
      return
    }
    const url = URL.createObjectURL(resultBlob)
    setDownloadUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [resultBlob])

  // Listening where a chapter starts, in the file itself, before anything is
  // made. One element for the whole tool, always there, so it can let go of
  // the file before its URL is revoked (Safari logs an error otherwise).
  useEffect(() => {
    const audio = previewRef.current
    if (!file || !audio) return
    const url = URL.createObjectURL(file.slice(0, file.size, previewType(file)))
    audio.src = url
    return () => {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      setPreviewOk(true)
    }
  }, [file])

  // A list made again (detect, split evenly) drops the chapter being listened
  // to, and making the M4B stops the listening.
  useEffect(() => {
    if (playingId && !rows.some((r) => r.id === playingId)) previewRef.current?.pause()
  }, [rows, playingId])
  useEffect(() => {
    if (isEncoding) previewRef.current?.pause()
  }, [isEncoding])

  const togglePreview = (id: string, startMs: number) => {
    const audio = previewRef.current
    if (!audio) return
    if (playingId === id) {
      audio.pause()
      return
    }
    audio.currentTime = Math.max(0, startMs / 1000 - PREVIEW_LEAD_SEC)
    setPlayedSec(audio.currentTime)
    setPlayingId(id)
    audio.play().catch(() => setPlayingId(null))
  }

  const coverPreview = coverMode === 'remove' ? null : coverMode === 'replace' ? replaceUrl : originalUrl
  const hadOriginal = originalCoverFile !== null

  const handleReset = () => {
    setFile(null)
    loadedRef.current = null
    setAddedAgain(false)
    setRows([])
    setMetadata({ ...EMPTY_METADATA })
    setDurationMs(0)
    setBitrate(64)
    setLowSource(null)
    setMono(false)
    setSource({})
    setChapterCount('')
    setNote(null)
    setReplaced(null)
    setCoverMode('keep')
    setOriginalCoverFile(null)
    setUnreadableCover(false)
    setReplaceFile(null)
    setCoverError(null)
    setInputError(null)
    setProgress(idleProgress)
    setResultBlob(null)
  }

  const onDrop = useCallback(async (accepted: File[]) => {
    const visible = accepted.filter((f) => !f.name.startsWith('.'))
    // One audio file, optionally with its cue sheet.
    const cueFile = visible.find((f) => isCueFile(f.name)) ?? null
    const candidate = visible.find((f) => hasAcceptedExtension(f.name))
    if (!candidate) {
      if (visible.length > 0) {
        setInputError(
          cueFile
            ? 'Drop the audio file together with its cue sheet.'
            : `That file type is not supported. Drop an M4B or an ${AUDIO_FORMATS_TEXT} file.`,
        )
      }
      return
    }
    setInputError(null)
    setProgress(idleProgress)
    setResultBlob(null)
    setProbing(true)
    // Warm the ffmpeg core so its one-time download (about 10 MB) overlaps with the
    // user setting up chapters, instead of stalling the first conversion.
    void getFFmpeg().catch(() => {})

    // Whether the new file has replaced what was there: a failure before that
    // leaves the file and chapters there were.
    let taken = false
    try {
      // Nothing to probe (and the browser's player logs an error trying).
      if (candidate.size === 0) throw new Error(UNREADABLE_AUDIO)
      const meta = await extractMetadata(candidate)
      let dur = meta.durationMs ?? 0
      if (!dur) {
        try {
          dur = await probeDurationMs(candidate, `chapterize_probe_${Date.now()}`)
        } catch (err) {
          if (isEngineLoadError(err)) throw err
          dur = 0
        }
      }
      // Without a length the chapters can't be placed: said now, not at Create.
      if (!(dur > 0)) throw new Error(UNREADABLE_AUDIO)

      // The same file added again (same name and length), as the message
      // after "changed, moved or deleted" asks: it takes the place of the one
      // that can't be read, and the chapters, details and cover set stay.
      const loaded = loadedRef.current
      if (!cueFile && loaded && loaded.name === candidate.name && Math.abs(loaded.durationMs - dur) < 1000) {
        setFile(candidate)
        setDurationMs(dur)
        loadedRef.current = { name: candidate.name, durationMs: dur }
        setAddedAgain(true)
        return
      }

      taken = true
      setAddedAgain(false)
      setNote(null)
      setReplaced(null)
      setChapterCount('')
      if (!ownSettingsRef.current) {
        const { minGapSec, minChapterMin } = silenceDefaults(dur)
        setMinGapSec(String(minGapSec))
        setMinChapterMin(String(minChapterMin))
      }
      setCoverMode('keep')
      setReplaceFile(null)
      setCoverError(null)
      setUnreadableCover(false)
      setFile(candidate)
      setDurationMs(dur)
      loadedRef.current = { name: candidate.name, durationMs: dur }
      setRows([{ id: crypto.randomUUID(), timeStr: '0:00:00', title: 'Chapter 1' }])

      // A book that has chapters keeps them as the starting point; a cue sheet
      // dropped with it still wins below.
      const own = await ownChapters(candidate)
      const fromOwn = own ? rowsFromMarks(own, dur) : null
      if (fromOwn && fromOwn.rows.length > 1) {
        const { rows: ownRows, leftOut } = fromOwn
        setRows(ownRows)
        setNote({
          text:
            `The ${ownRows.length} chapters this file already has. Change them below, or replace them with one of the options above.` +
            (leftOut > 0
              ? ` ${leftOut} chapter${leftOut === 1 ? ' was' : 's were'} left out: past the end of the file, or in the same second as the one before.`
              : ''),
          found: true,
        })
      }

      const sheet = cueFile ? parseCue(decodeCueBytes(new Uint8Array(await cueFile.arrayBuffer()))) : null
      if (cueFile && !sheet) {
        setNote({ text: `"${cueFile.name}" doesn't list any tracks, so it was ignored.`, found: false })
      } else if (cueFile && sheet && sheet.files.length > 1) {
        setNote({
          text: `"${cueFile.name}" covers ${sheet.files.length} files; cue sheets for one file are what's supported so far.`,
          found: false,
        })
      } else if (cueFile && sheet) {
        const { rows: cueRows, leftOut } = rowsFromMarks(sheet.chapters, dur)
        setRows(cueRows)
        const n = cueRows.length
        setNote({
          text:
            `${n} chapter${n === 1 ? '' : 's'} from "${cueFile.name}".` +
            (leftOut > 0
              ? ` ${leftOut} track${leftOut === 1 ? ' was' : 's were'} left out: past the end of the file, or in the same second as the one before.`
              : ''),
          found: true,
        })
      }
      // Tags first; a cue sheet's title and performer only fill what the tags leave empty.
      const usableSheet = sheet && sheet.files.length <= 1 ? sheet : null
      setMetadata({
        title: meta.title ?? usableSheet?.title ?? fileBaseName(candidate.name),
        author: meta.author ?? usableSheet?.performer ?? '',
        narrator: meta.narrator ?? '',
        year: meta.year ?? '',
        genre: meta.genre ?? 'Audiobook',
        description: meta.description ?? '',
        series: meta.series ?? '',
        seriesPart: meta.seriesPart ?? '',
        disc: meta.disc ?? '',
      })
      // Checked like a picked cover: one the browser can't decode would only
      // fail the run when it gets to the cover.
      const embeddedCover = meta.coverFile && (await isDecodableImage(meta.coverFile)) ? meta.coverFile : null
      setOriginalCoverFile(embeddedCover)
      setUnreadableCover(meta.coverFile != null && embeddedCover == null)
      // A file of 48 kbps or less starts on the setting that keeps it: at 64
      // the M4B would be bigger and no better.
      const low = lowSourceKbps([meta])
      setLowSource(low)
      setBitrate(low != null ? suggestBitrate({ files: [meta], genre: 'Audiobook' }) : 64)
      setMono(false)
      setSource({ channels: meta.sourceChannels, sampleRate: meta.sourceSampleRate })
    } catch (err) {
      setInputError(readFailureMessage(err, UNREADABLE_AUDIO))
      if (taken) {
        setFile(null)
        loadedRef.current = null
      }
    } finally {
      setProbing(false)
    }
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple: true })

  // ---- chapter rows ----
  const updateRow = (id: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const removeRow = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id))
  const addRow = () => setRows((rs) => [...rs, { id: crypto.randomUUID(), timeStr: '', title: `Chapter ${rs.length + 1}` }])
  const sortRows = () =>
    setRows((rs) =>
      [...rs].sort((a, b) => (parseTimecode(a.timeStr) ?? Infinity) - (parseTimecode(b.timeStr) ?? Infinity)),
    )

  // ---- generators ----
  /** Put a new list in the place of the one there, which Undo brings back. */
  const replaceRows = (next: Row[]) => {
    const before = rowsRef.current
    setReplaced(rowsKey(before) === NO_CHAPTERS_KEY ? null : { rows: before, by: rowsKey(next) })
    setRows(next)
  }
  // Next to the note about the new list, and only while that list is as it was
  // made: later changes would be lost.
  const canUndo = note !== null && replaced !== null && replaced.by === rowsKey(rows)
  const undoReplace = () => {
    if (!replaced) return
    setRows(replaced.rows)
    setReplaced(null)
    setNote({ text: 'The chapters that were there are back.', found: true })
  }

  const applyEqual = () => {
    if (durationMs <= 0) return
    const num = Number(equalValue)
    if (!Number.isFinite(num) || num <= 0) return
    // Chapter times are whole seconds, so two marks can't share a second.
    // Cap the split accordingly, otherwise the generator would produce duplicate
    // times that its own validation immediately rejects.
    const maxChapters = Math.max(1, Math.floor(durationMs / 1000))
    const requested = Math.floor(num)
    const capped = equalUnit === 'chapters' && requested > maxChapters
    const starts =
      equalUnit === 'chapters'
        ? proposeEqualChapters(durationMs, { count: Math.min(requested, maxChapters) })
        : proposeEqualChapters(durationMs, { intervalMs: Math.max(Math.round(num * 60_000), 1000) })
    replaceRows(rowsFromStarts(starts))
    const n = `${starts.length} chapter${starts.length === 1 ? '' : 's'}`
    setNote(
      capped
        ? { text: `This file is only ${Math.floor(durationMs / 1000)} s long, so it was split into ${n}.`, found: false }
        : { text: `Split evenly into ${n}.`, found: true },
    )
  }

  // What to look for: a number of chapters, or else pauses of some length.
  // Chapter times are whole seconds, so no more chapters than seconds, and
  // none shorter than one.
  const wantedCount = Math.min(Math.floor(Number(chapterCount)), Math.floor(durationMs / 1000))
  const byCount = wantedCount >= 2
  const silenceSettings = (): SilenceSettings => {
    if (byCount) return { count: wantedCount }
    const or = (typed: string, otherwise: number) => (Number(typed) > 0 ? Number(typed) : otherwise)
    const defaults = silenceDefaults(durationMs)
    return {
      minGapMs: Math.max(100, Math.round(or(minGapSec, defaults.minGapSec) * 1000)),
      minChapterMs: Math.max(1000, Math.round(or(minChapterMin, defaults.minChapterMin) * 60_000)),
    }
  }

  /** The pauses in the file: from the last scan, or a new one when that one is of no use. */
  const findPauses = async (file: File, minGapMs: number): Promise<{ scan: PauseScan; scanned: boolean }> => {
    const last = scanRef.current
    if (last && last.file === file && last.scan.minGapMs <= minGapMs) return { scan: last.scan, scanned: false }
    const scan = await scanForPauses(file, { minGapMs: Math.min(minGapMs, SCAN_GAP_MS), durationMs }, (p) => {
      if (!cancelledRef.current) setProgress(p)
    })
    return { scan, scanned: true }
  }

  const runSilenceDetection = async () => {
    if (!file || isBusy) return
    cancelledRef.current = false
    const settings = silenceSettings()
    setNote(null)
    try {
      const { scan, scanned } = await findPauses(file, 'count' in settings ? SCAN_GAP_MS : settings.minGapMs)
      if (cancelledRef.current) return
      scanRef.current = { file, scan }
      const result = chaptersAtPauses(scan.pauses, durationMs, settings)
      // Keep the chapters already in the list when it found none.
      const found = result.starts.length > 1
      if (found) replaceRows(rowsFromStarts(result.starts))
      setNote({ text: describeSilenceResult(result, settings), found })
      setProgress(idleProgress)
      trackEvent('chapters_detected', { chapterCount: result.starts.length, pauses: result.pauses, byCount: 'count' in settings, scanned })
    } catch (err) {
      // error surfaced via onProgress
      if (!cancelledRef.current) {
        trackFailure('detect_silence', err)
        resetFFmpegAfterFailure()
      }
    }
  }

  // ---- cover actions ----
  const replaceCover = async (f: File) => {
    // Kept in memory, so changing the file on disk later can't break the run.
    const picked = await pickCover(f)
    if (!picked.ok) {
      setCoverError(picked.problem)
      return
    }
    setCoverError(null)
    setReplaceFile(picked.cover)
    setCoverMode('replace')
  }

  // A file the converter handed over (its "Add chapters to this file" button):
  // load it as if it had been dropped here, then apply what the user had typed
  // and their cover there. Once, on arrival.
  useEffect(() => {
    const handoff = takeChapterizerHandoff()
    if (!handoff) return
    void (async () => {
      await onDrop(handoff.cue ? [handoff.file, handoff.cue] : [handoff.file])
      if (Object.keys(handoff.metadata).length > 0) setMetadata((m) => ({ ...m, ...handoff.metadata }))
      if (handoff.cover) await replaceCover(handoff.cover)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, on arrival
  }, [])

  const removeCover = () => {
    setReplaceFile(null)
    setCoverMode('remove')
  }
  const keepOriginalCover = () => {
    setReplaceFile(null)
    setCoverMode('keep')
  }

  // ---- validation ----
  // Per-row problems, so the offending chapter is marked in place rather than
  // only summarised next to the Convert button (hard to find in a long list).
  const startsMs = rows.map((r) => parseTimecode(r.timeStr))
  const lengthsMs = chapterLengthsMs(startsMs, durationMs)

  const rowIssues = (() => {
    const issues = new Map<string, string>()
    const seen = new Set<number>()
    for (const r of rows) {
      const ms = parseTimecode(r.timeStr)
      if (ms === null) {
        issues.set(r.id, 'Not a valid time — use H:MM:SS')
        continue
      }
      if (durationMs > 0 && ms >= durationMs) {
        issues.set(r.id, `Past the end of the file (${formatTimecode(durationMs)})`)
        continue
      }
      if (seen.has(ms)) {
        issues.set(r.id, 'Another chapter already starts at this time')
        continue
      }
      seen.add(ms)
    }
    return issues
  })()

  const parsedStarts = rows.map((r) => parseTimecode(r.timeStr))
  const anyInvalidTime = parsedStarts.some((s) => s === null)
  const sortedStarts = parsedStarts.filter((s): s is number => s !== null).sort((a, b) => a - b)
  const startsIncreasing = sortedStarts.every((v, i) => i === 0 || v > sortedStarts[i - 1])
  const hasZero = sortedStarts[0] === 0
  const withinDuration = durationMs > 0 ? sortedStarts.every((v) => v < durationMs) : true
  const yearOk = isValidYear(metadata.year)

  let invalidReason: string | null = null
  if (rows.length === 0) invalidReason = 'Add at least one chapter.'
  else if (anyInvalidTime) invalidReason = 'Every chapter needs a valid time (e.g. 1:23:45).'
  else if (!hasZero) invalidReason = 'The first chapter must start at 0:00:00.'
  else if (!startsIncreasing) invalidReason = 'Chapter times must be unique and increasing.'
  else if (!withinDuration) invalidReason = `Chapter times must be within the length (${formatTimecode(durationMs)}).`
  else if (!metadata.title.trim()) invalidReason = 'Enter a title for the audiobook.'
  else if (!yearOk) invalidReason = YEAR_PROBLEM
  const canConvert = invalidReason === null

  const handleConvert = async () => {
    if (!file || !canConvert || isBusy || startingRef.current) return
    startingRef.current = true
    try {
      // A file changed, moved or deleted on disk since it was added would fail
      // at once; found now, nothing starts and the message says what to do.
      if ((await unreadableNow([{ id: 'file', file }])).length > 0) {
        setProgress({ status: 'error', percent: 0, label: FILE_CHANGED })
        return
      }
      setAddedAgain(false)
      await convert(file)
    } finally {
      startingRef.current = false
    }
  }

  const convert = async (file: File) => {
    cancelledRef.current = false
    setResultBlob(null)
    const startedAt = Date.now()
    try {
      const chapters = rows.map((r) => ({ startMs: parseTimecode(r.timeStr) ?? 0, title: r.title }))
      const blob = await chapterizeFile({
        file,
        chapters,
        metadata,
        cover: { mode: coverMode, file: coverMode === 'replace' ? replaceFile : originalCoverFile },
        bitrate,
        mono,
        durationMs,
        onProgress: (p) => {
          if (!cancelledRef.current) setProgress(p)
        },
      })
      setResultBlob(blob)
      trackEvent('file_chapterized', {
        chapterCount: chapters.length,
        bitrate,
        mono,
        hasDescription: metadata.description.trim() !== '',
        hasSeries: metadata.series.trim() !== '',
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      })
    } catch (err) {
      // Error surfaced via the onProgress 'error' event.
      if (!cancelledRef.current) {
        trackFailure('chapterize', err, {
          chapterCount: rows.length,
          audioDurationSec: Math.round(durationMs / 1000),
          inputMb: Math.round((file.size / (1024 * 1024)) * 10) / 10,
          inputFormat: audioFormatOf(file.name),
          bitrateKbps: bitrate,
          mono,
          elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        })
        resetFFmpegAfterFailure()
      }
    }
  }

  const handleCancel = () => {
    cancelledRef.current = true
    terminateFFmpeg()
    setProgress(idleProgress)
  }

  const downloadName = (() => {
    const author = safeFileName(metadata.author)
    const title = safeFileName(metadata.title)
    if (author && title) return `${author} - ${title}.m4b`
    if (title) return `${title}.m4b`
    if (file) return `${safeFileName(fileBaseName(file.name))}.m4b`
    return 'audiobook.m4b'
  })()

  const inputBase =
    'w-full rounded-md border bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-accent-500 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-400 border-zinc-300 dark:border-zinc-700'
  const labelClass = 'mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300'
  const fieldLabel = 'mb-1 block text-xs text-zinc-500 dark:text-zinc-400'
  const smallBtn =
    'inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'

  return (
    <div className="mt-4">
      {/* No controls, so not shown: the chapter rows' play buttons drive it. */}
      <audio
        ref={previewRef}
        preload="metadata"
        onPause={() => setPlayingId(null)}
        onEnded={() => setPlayingId(null)}
        onTimeUpdate={(e) => setPlayedSec(e.currentTarget.currentTime)}
        onError={(e) => {
          if (!e.currentTarget.error) return
          setPreviewOk(false)
          setPlayingId(null)
        }}
      />
      <div
        {...getRootProps()}
        role="button"
        aria-label="Drop an audio file here, or press Enter to browse"
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          isDragActive
            ? 'border-accent-500 bg-accent-50 dark:border-accent-400 dark:bg-accent-950/40'
            : 'border-zinc-300 hover:border-zinc-400 dark:border-zinc-700 dark:hover:border-zinc-600'
        }`}
      >
        <input {...getInputProps()} aria-label="Choose an audio file to add chapters to" accept={`${AUDIO_ACCEPT},.m4b,.cue`} />
        <Upload size={32} className="text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
        <p className="mt-3 text-base font-medium text-zinc-800 dark:text-zinc-100">
          {isDragActive ? 'Drop your audio file here' : <DropPrompt mouse="Drop a single audio file, or click to browse" touch="Tap to choose an audio file" />}
        </p>
        <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
          {AUDIO_FORMATS_LABEL} · M4B · one long file → chaptered M4B · add its .cue for exact chapters
        </p>
      </div>

      {inputError && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {inputError} To merge several files into one audiobook, use the{' '}
            <Link href="/" className="underline hover:no-underline">
              main converter
            </Link>
            .
          </span>
        </div>
      )}

      {probing && (
        <div className="mt-4 flex items-center gap-2 rounded-md border border-zinc-200 bg-white p-3 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          <Loader2 size={16} className="animate-spin text-accent-600 dark:text-accent-400" aria-hidden="true" />
          Reading file…
        </div>
      )}

      {file && !probing && (
        <>
          <div className="mt-4 flex items-start gap-3 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <FileAudio size={20} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">{file.name}</p>
              <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                {formatBytes(file.size)}
                {durationMs > 0 && ` · ${formatTimecode(durationMs)}`}
              </p>
              {addedAgain && (
                <p role="status" className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                  Added again. The chapters and details you set are kept.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleReset}
              aria-label="Remove file"
              className="shrink-0 rounded p-1 text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:hover:text-zinc-200"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Generators */}
          <section aria-label="Auto-fill chapters" className="mt-6 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Fill in chapters</h2>
            <div className="mt-3 flex items-end gap-2">
              <div>
                <label htmlFor="equal-value" className={fieldLabel}>Split evenly</label>
                <div className="flex items-center gap-2">
                  <input
                    id="equal-value" type="number" min={1} value={equalValue} disabled={isBusy}
                    onChange={(e) => setEqualValue(e.target.value)}
                    className={`${inputBase} !w-20 font-mono`}
                  />
                  <select value={equalUnit} disabled={isBusy} aria-label="Chapters or minutes"
                    onChange={(e) => setEqualUnit(e.target.value as 'chapters' | 'minutes')} className={`${inputBase} !w-auto`}>
                    <option value="chapters">chapters</option>
                    <option value="minutes">min each</option>
                  </select>
                </div>
              </div>
              <button type="button" onClick={applyEqual} disabled={isBusy || durationMs <= 0} className={smallBtn}>
                <Split size={14} aria-hidden="true" /> Apply
              </button>
            </div>

            <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-700">
              <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
                <div>
                  <label htmlFor="chapter-count" className={fieldLabel}>Number of chapters</label>
                  <input
                    id="chapter-count" type="number" min={2} step={1} value={chapterCount} disabled={isBusy}
                    placeholder="if known" aria-describedby="silence-help"
                    onChange={(e) => setChapterCount(e.target.value)}
                    className={`${inputBase} !w-28 font-mono`}
                  />
                </div>
                <span className="pb-2 text-sm text-zinc-500 dark:text-zinc-400">or</span>
                {/* A number of chapters is enough by itself. */}
                <div className={byCount ? 'opacity-50' : undefined}>
                  <label htmlFor="min-gap" className={fieldLabel}>Pauses of at least</label>
                  <div className="flex items-center gap-2">
                    <input
                      id="min-gap" type="number" min={0.2} step={0.1} value={minGapSec} disabled={isBusy || byCount}
                      onChange={(e) => {
                        ownSettingsRef.current = true
                        setMinGapSec(e.target.value)
                      }}
                      className={`${inputBase} !w-20 font-mono`}
                    />
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">sec</span>
                  </div>
                </div>
                <div className={byCount ? 'opacity-50' : undefined}>
                  <label htmlFor="min-chapter" className={fieldLabel}>Shortest chapter</label>
                  <div className="flex items-center gap-2">
                    <input
                      id="min-chapter" type="number" min={0.1} step={0.5} value={minChapterMin} disabled={isBusy || byCount}
                      onChange={(e) => {
                        ownSettingsRef.current = true
                        setMinChapterMin(e.target.value)
                      }}
                      className={`${inputBase} !w-20 font-mono`}
                    />
                    <span className="text-sm text-zinc-500 dark:text-zinc-400">min</span>
                  </div>
                </div>
                <button type="button" onClick={() => void runSilenceDetection()} disabled={isBusy} className={smallBtn}>
                  <ScanLine size={14} aria-hidden="true" /> Detect from silence
                </button>
              </div>
              <p id="silence-help" className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
                Know how many chapters there are? Fill that in, and they start at the longest pauses. Otherwise every
                pause that&apos;s long enough starts one. The first time, the whole file is scanned, which takes a while
                for a long book; after that, other settings apply at once.
              </p>
            </div>
            <div className={`flex flex-wrap items-baseline gap-x-2 ${note ? 'mt-3' : ''}`}>
              <p role="status" aria-live="polite"
                className={`text-xs ${note?.found ? 'text-zinc-700 dark:text-zinc-300' : 'text-amber-700 dark:text-amber-400'}`}>
                {note?.text}
              </p>
              {canUndo && (
                <button type="button" onClick={undoReplace} disabled={isBusy}
                  className="inline-flex items-center gap-1 rounded text-xs font-medium text-accent-700 underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:text-accent-300">
                  <Undo2 size={12} aria-hidden="true" /> Undo
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
              Nothing is made yet: check the chapters below, listen where each one starts, and detect again or change them
              as you like.
            </p>
          </section>

          {/* Chapters */}
          <section aria-label="Chapters" className="mt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Chapters <span className="font-mono text-sm font-normal text-zinc-500 dark:text-zinc-400">({rows.length})</span>
              </h2>
              <button type="button" onClick={addRow}
                className="inline-flex items-center gap-1 rounded-md border border-accent-300 bg-accent-50 px-2.5 py-1.5 text-xs font-medium text-accent-700 hover:bg-accent-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:border-accent-500/40 dark:bg-accent-950/40 dark:text-accent-300">
                <Plus size={13} aria-hidden="true" /> Add chapter
              </button>
            </div>

            <ChapterTools<Row[]>
              idPrefix="ch-chapters"
              chapters={rows.map((r, i) => ({ title: r.title, startMs: startsMs[i] }))}
              onTitles={(titles) => setRows((rs) => rs.map((r, i) => ({ ...r, title: titles[i] ?? r.title })))}
              onTimedList={(list) => {
                const { rows: next, leftOut } = rowsFromMarks(list, durationMs)
                setRows(next)
                // The note about the chapters before (found, split, from the file) no longer fits.
                setNote(null)
                return leftOut
              }}
              snapshot={() => rows}
              restore={setRows}
              disabled={isBusy}
            />

            {!previewOk && (
              <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
                This browser can&apos;t play this file&apos;s format, so you can&apos;t listen to the chapters here. The M4B
                is made all the same.
              </p>
            )}

            <ul className="flex flex-col gap-2">
              {rows.map((r, i) => {
                const issue = rowIssues.get(r.id)
                const startMs = startsMs[i]
                const lengthMs = lengthsMs[i]
                const playing = playingId === r.id
                return (
                  <li key={r.id} className={`rounded-lg border bg-zinc-50 px-3 py-2 dark:bg-zinc-900 ${
                    issue ? 'border-rose-300 dark:border-rose-800' : 'border-zinc-200 dark:border-zinc-800'
                  }`}>
                    <div className="flex items-center gap-1 sm:gap-2">
                    {previewOk && (
                      <button
                        type="button"
                        disabled={startMs == null}
                        onClick={() => startMs != null && togglePreview(r.id, startMs)}
                        aria-label={playing ? 'Pause' : `Listen from just before ${r.timeStr}`}
                        className="flex h-11 w-9 shrink-0 items-center justify-center rounded text-accent-600 hover:text-accent-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:text-zinc-300 sm:w-11 dark:text-accent-400 dark:hover:text-accent-300 dark:disabled:text-zinc-700"
                      >
                        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                      </button>
                    )}
                    <input
                      type="text" value={r.timeStr}
                      onChange={(e) => updateRow(r.id, { timeStr: e.target.value })}
                      onBlur={sortRows}
                      aria-label="Chapter start time" placeholder="0:00:00"
                      aria-invalid={issue ? true : undefined}
                      title={issue}
                      className={`w-24 shrink-0 rounded border bg-white px-2 py-1 text-center font-mono text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-accent-500/30 dark:bg-zinc-950 dark:text-zinc-100 ${
                        issue ? 'border-rose-400 dark:border-rose-700' : 'border-zinc-300 dark:border-zinc-700'
                      }`}
                    />
                    <input
                      type="text" value={r.title}
                      onChange={(e) => updateRow(r.id, { title: e.target.value })}
                      aria-label="Chapter title" placeholder="Chapter title"
                      className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 py-1 text-sm text-zinc-900 hover:border-zinc-300 focus:border-accent-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent-500/30 dark:text-zinc-100 dark:hover:border-zinc-700 dark:focus:bg-zinc-950"
                    />
                    {/* How long the chapter runs; where the file is while it plays. Phones: under the row. */}
                    <span className="hidden w-16 shrink-0 text-right font-mono text-xs sm:block">
                      {playing ? (
                        <span className="text-accent-700 dark:text-accent-400">
                          <span className="sr-only">Playing at </span>
                          {formatTimecode(playedSec * 1000)}
                        </span>
                      ) : lengthMs != null ? (
                        <span className="text-zinc-500 dark:text-zinc-400">
                          <span className="sr-only">Length </span>
                          {formatDuration(lengthMs / 1000)}
                        </span>
                      ) : null}
                    </span>
                    <button type="button" onClick={() => removeRow(r.id)} aria-label="Remove chapter"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-zinc-500 dark:hover:text-rose-400">
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                    </div>
                    {issue && <p className="mt-1 pl-1 text-xs text-rose-600 dark:text-rose-400">{issue}</p>}
                    {playing && (
                      <p className="mt-1 pl-1 font-mono text-xs text-accent-700 sm:hidden dark:text-accent-400">
                        Playing at {formatTimecode(playedSec * 1000)}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              Times are measured from the start of the file (H:MM:SS). The list reorders itself by time as you edit.
              {previewOk && ' The play button plays the file from two seconds before a chapter starts, so you hear whether it starts in the right place.'}
            </p>
          </section>

          {/* Metadata */}
          <section aria-label="Audiobook details" className="mt-6">
            <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">Audiobook details</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="ch-title" className={labelClass}>Title</label>
                <input id="ch-title" type="text" value={metadata.title}
                  onChange={(e) => setMetadata((m) => ({ ...m, title: e.target.value }))} className={inputBase} />
              </div>
              <div>
                <label htmlFor="ch-author" className={labelClass}>Author</label>
                <input id="ch-author" type="text" value={metadata.author}
                  onChange={(e) => setMetadata((m) => ({ ...m, author: e.target.value }))} className={inputBase} />
              </div>
              <div>
                <label htmlFor="ch-narrator" className={labelClass}>Narrator</label>
                <input id="ch-narrator" type="text" value={metadata.narrator}
                  onChange={(e) => setMetadata((m) => ({ ...m, narrator: e.target.value }))} className={inputBase} />
              </div>
              <div>
                <label htmlFor="ch-year" className={labelClass}>Year or date</label>
                <input id="ch-year" type="text" maxLength={10} value={metadata.year} placeholder="e.g. 1937-09-21"
                  onChange={(e) => setMetadata((m) => ({ ...m, year: e.target.value }))}
                  className={`${inputBase} font-mono ${yearOk ? '' : '!border-rose-400 dark:!border-rose-700'}`} />
              </div>
              <div>
                <label htmlFor="ch-genre" className={labelClass}>Genre</label>
                <select id="ch-genre" value={metadata.genre}
                  onChange={(e) => setMetadata((m) => ({ ...m, genre: e.target.value as Genre }))} className={inputBase}>
                  {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2">
                <SeriesDescriptionFields
                  idPrefix="ch"
                  value={metadata}
                  onChange={(patch) => setMetadata((m) => ({ ...m, ...patch }))}
                  inputClass={inputBase}
                  labelClass={labelClass}
                />
              </div>
            </div>
          </section>

          {/* Cover + bitrate */}
          <section aria-label="Cover and quality" className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div>
              <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">Cover</h2>
              <div className="flex items-start gap-4">
                {/* Always white: the embedded cover is letterboxed onto white, so a
                    dark frame would misrepresent the actual output in dark mode. */}
                <div className="flex h-[96px] w-[96px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800">
                  {coverPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={coverPreview} alt="Cover" className="h-full w-full object-contain" />
                  ) : (
                    <ImageIcon size={24} className="text-zinc-300 dark:text-zinc-600" aria-hidden="true" />
                  )}
                </div>
                <div className="flex-1 text-sm text-zinc-600 dark:text-zinc-400">
                  <p className="text-xs">
                    {coverMode === 'remove'
                      ? 'No cover.'
                      : coverMode === 'replace'
                        ? 'Using a new cover image.'
                        : hadOriginal
                          ? "Keeping the file's cover."
                          : unreadableCover
                            ? "This file's cover can't be read, so it's left out. Add one instead?"
                            : 'No cover in this file — add one.'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-50 focus-within:ring-2 focus-within:ring-accent-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
                      <ImageIcon size={12} aria-hidden="true" />
                      {hadOriginal || coverMode === 'replace' ? 'Replace' : 'Add cover'}
                      <input type="file" accept={IMAGE_ACCEPT} className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void replaceCover(f)
                          e.target.value = ''
                        }}
                      />
                    </label>
                    {coverMode !== 'remove' && (hadOriginal || coverMode === 'replace') && (
                      <button type="button" onClick={removeCover}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
                        <X size={12} aria-hidden="true" /> Remove
                      </button>
                    )}
                    {coverMode !== 'keep' && hadOriginal && (
                      <button type="button" onClick={keepOriginalCover}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
                        <RotateCcw size={12} aria-hidden="true" /> Keep original
                      </button>
                    )}
                  </div>
                  {coverError && <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">{coverError}</p>}
                </div>
              </div>
            </div>

            <div>
              <span className={labelClass}>Bitrate</span>
              <div className="inline-flex overflow-hidden rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Bitrate">
                {BITRATES.map((b) => (
                  <button key={b} type="button" onClick={() => setBitrate(b)} aria-pressed={bitrate === b}
                    className={`px-3 py-2 font-mono text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                      bitrate === b ? 'bg-accent-600 text-white' : 'bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                    }`}>
                    {b}k
                  </button>
                ))}
              </div>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {lowSource != null && bitrate < 64
                  ? `Your file is ${lowSource} kbps, so ${bitrate} kbps keeps everything in it.`
                  : '64 kbps is the audiobook standard.'}
              </p>
              {source.channels !== 1 && (
                <MonoOption checked={mono} onChange={setMono} bitrate={bitrate} sampleRate={source.sampleRate ?? 44100} />
              )}
            </div>
            <TooLongWarning durationSec={durationMs / 1000} />
          </section>

          {/* Convert */}
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={handleConvert}
              aria-disabled={!canConvert || isBusy || undefined}
              aria-describedby={!canConvert ? 'ch-help' : undefined}
              className={`inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                !canConvert || isBusy ? 'cursor-not-allowed bg-accent-600/50' : 'bg-accent-600 hover:bg-accent-700'
              }`}
            >
              {isEncoding ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Split size={16} aria-hidden="true" />}
              {isEncoding ? 'Converting…' : 'Create chaptered M4B'}
            </button>
            {isBusy && (
              <button type="button" onClick={handleCancel}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700">
                <X size={14} aria-hidden="true" /> Cancel
              </button>
            )}
            {!canConvert && !isBusy && invalidReason && (
              <p id="ch-help" className="text-xs text-zinc-500 dark:text-zinc-400">{invalidReason}</p>
            )}
          </div>
        </>
      )}

      {isBusy && (
        <div className="mt-4 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900" aria-live="polite">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate text-zinc-800 dark:text-zinc-100">{progress.label}</span>
            <span className="shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{progress.percent}%</span>
          </div>
          <div role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label={isDetecting ? 'Silence scan progress' : 'Conversion progress'}
            className="mt-2 h-2 overflow-hidden rounded bg-zinc-200 dark:bg-zinc-800">
            <div className="h-full bg-accent-500 transition-all" style={{ width: `${progress.percent}%` }} />
          </div>
          {eta && <p className="mt-1.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">{eta}</p>}
          <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
            Running locally in your browser — no upload needed. Your screen stays awake; just keep this tab open until it finishes.
          </p>
        </div>
      )}

      {progress.status === 'error' && (
        <ToolError title="Adding chapters failed." message={progress.label} onDismiss={() => setProgress(idleProgress)} />
      )}

      {resultBlob && downloadUrl && (
        <div className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
          <div className="flex items-start gap-3" role="status">
            <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div className="flex-1">
              <p className="font-semibold text-emerald-900 dark:text-emerald-100">Your chaptered audiobook is ready</p>
              <p className="mt-0.5 font-mono text-xs text-emerald-700 dark:text-emerald-300">
                {downloadName} · {formatBytes(resultBlob.size)}
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={downloadUrl} download={downloadName} onClick={() => setDownloaded(true)}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                downloaded
                  ? 'border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}>
              {downloaded ? <Check size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
              {downloaded ? 'Downloaded ✓' : 'Download M4B'}
            </a>
            <button type="button" onClick={handleReset}
              className="inline-flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800">
              <RotateCcw size={14} aria-hidden="true" /> Do another
            </button>
            <EditResultButton blob={resultBlob} fileName={downloadName} />
          </div>
          <WhereToListen />
          <OutputPreview file={resultBlob} fileName={downloadName} />
        </div>
      )}
    </div>
  )
}
