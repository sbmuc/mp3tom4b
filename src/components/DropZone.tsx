'use client'

import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { useDropzone } from 'react-dropzone'
import { Bookmark, BookOpen, Image as ImageIcon, Lock, Upload, X } from 'lucide-react'
import { useConversionStore } from '@/lib/store/conversionStore'
import { guessType, isZipFile, unzipFiles } from '@/lib/archive/zip'
import { decodeCueBytes, parseCue } from '@/lib/audio/cue'
import { AUDIO_ACCEPT, AUDIO_EXTENSIONS, AUDIO_FORMATS_LABEL, AUDIO_FORMATS_TEXT, isDrmFile, validateFiles } from '@/lib/audio/validate'
import { fileNameToChapterTitle, stripTrackNumbers } from '@/lib/audio/format'
import { extractMetadata } from '@/lib/audio/metadata'
import { IMAGE_ACCEPT, IMAGE_EXTENSIONS, isDecodableImage, pickCover } from '@/lib/image/validate'
import { getFFmpeg } from '@/lib/ffmpeg/client'
import { probeDurationViaAudioElement } from '@/lib/ffmpeg/probe'
import type { AudioFile, ExtractedMetadata } from '@/types'
import DropPrompt from '@/components/DropPrompt'

// Sidecar files common in audiobook folders. Still reported when skipped —
// dropping a folder shouldn't silently swallow things the user can see in it.
const JUNK_EXTENSIONS = new Set(['.txt', '.nfo', '.log', '.m3u', '.m3u8', '.sfv', '.pdf', '.xml', '.json'])

/** "a.txt, b.pdf and 2 more" — keeps a long skip list readable. */
function formatNameList(names: string[], max = 3): string {
  if (names.length <= max) return names.join(', ')
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

function getExt(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

type FileClass = 'audio' | 'image' | 'cue' | 'drm' | 'junk' | 'unknown'

function classifyFile(file: File): FileClass {
  return classifyName(file.name)
}

function classifyName(name: string): FileClass {
  if (name.startsWith('.')) return 'junk'
  const ext = getExt(name)
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (ext === '.cue') return 'cue'
  if (isDrmFile(name)) return 'drm'
  if (JUNK_EXTENSIONS.has(ext)) return 'junk'
  return 'unknown'
}

function pickBestCoverImage(images: File[]): File {
  if (images.length === 1) return images[0]
  const score = (f: File): number => {
    const n = f.name.replace(/\.[^.]+$/, '').toLowerCase()
    if (/^cover/.test(n)) return 5
    if (/^folder/.test(n)) return 4
    if (/^front/.test(n)) return 3
    if (/^album/.test(n)) return 2
    if (n.includes('cover')) return 1
    return 0
  }
  return [...images].sort((a, b) => {
    const sd = score(b) - score(a)
    return sd !== 0 ? sd : b.size - a.size
  })[0]
}

interface MatchableFile {
  id: string
  name: string
  size: number
  durationMs: number | null
}

function fileSecondsToMs(seconds: number | null): number | null {
  return seconds == null ? null : Math.round(seconds * 1000)
}

function findDuplicate(
  candidate: { size: number; durationMs: number | null; name: string },
  pool: MatchableFile[]
): string | null {
  for (const existing of pool) {
    // Require a name match too: two genuinely different files can share an exact
    // byte size and duration (e.g. fixed-length WAV blocks), and deduping those
    // would silently drop chapters. Same name + size + duration is a real dupe.
    if (existing.name !== candidate.name) continue
    if (existing.size !== candidate.size) continue
    if (candidate.durationMs == null || existing.durationMs == null) {
      console.warn(
        `[mp3tom4b] Duplicate check fell back to name+size for "${candidate.name}" — duration data unavailable.`
      )
      return existing.id
    }
    if (existing.durationMs === candidate.durationMs) return existing.id
  }
  return null
}

interface NoticeLink {
  href: string
  label: string
}

interface DropNotice {
  id: string
  message: string
  /** Links shown after the message, such as the tools that take an M4B. */
  links?: NoticeLink[]
}

const M4B_TOOL_LINKS: NoticeLink[] = [
  { href: '/edit-m4b-chapters', label: 'Edit chapters' },
  { href: '/compress-m4b', label: 'Compress' },
  { href: '/merge-m4b', label: 'Merge' },
  { href: '/m4b-to-mp3', label: 'Split to MP3' },
]

export default function DropZone() {
  const addFiles = useConversionStore((s) => s.addFiles)
  const applyAutoMetadata = useConversionStore((s) => s.applyAutoMetadata)
  const applySmartBitrate = useConversionStore((s) => s.applySmartBitrate)
  const setDuplicateNotice = useConversionStore((s) => s.setDuplicateNotice)
  const flashFiles = useConversionStore((s) => s.flashFiles)
  const setCoverFileDrop = useConversionStore((s) => s.setCoverFileDrop)
  const setCue = useConversionStore((s) => s.setCue)
  const isEmpty = useConversionStore((s) => s.files.length === 0)

  const [notices, setNotices] = useState<DropNotice[]>([])
  const noticeTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const folderNameRef = useRef<string | null>(null)

  const addNotice = useCallback((message: string, persist = false, links?: NoticeLink[]): string => {
    const id = crypto.randomUUID()
    setNotices((prev) => [...prev, { id, message, links }])
    // "Skipped" / "couldn't read" notices persist until dismissed so they aren't
    // missed in a large drop; informational ones auto-dismiss after 6s.
    if (!persist) {
      const timer = setTimeout(() => {
        setNotices((prev) => prev.filter((n) => n.id !== id))
        noticeTimersRef.current.delete(id)
      }, 6000)
      noticeTimersRef.current.set(id, timer)
    }
    return id
  }, [])

  const updateNotice = useCallback((id: string, message: string) => {
    setNotices((prev) => prev.map((n) => (n.id === id ? { ...n, message } : n)))
  }, [])

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((n) => n.id !== id))
    const t = noticeTimersRef.current.get(id)
    if (t) { clearTimeout(t); noticeTimersRef.current.delete(id) }
  }, [])

  // Capture folder name from the raw drop event before react-dropzone processes it
  const captureDropInfo = useCallback((e: React.DragEvent) => {
    folderNameRef.current = null
    const items = e.dataTransfer?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const entry = (items[i] as unknown as { webkitGetAsEntry?: () => FileSystemEntry }).webkitGetAsEntry?.()
      if (entry?.isDirectory) {
        folderNameRef.current = entry.name as string
        break
      }
    }
  }, [])

  const onDrop = useCallback(
    async (accepted: File[]) => {
      // Filter hidden files that come through in folder drops (.DS_Store, ._filename, etc.)
      const allFiles = accepted.filter((f) => !f.name.startsWith('.') && !isZipFile(f))
      const skippedNonAudio: string[] = []
      // Copy-protected books, loose or in a ZIP: named as such, not as "not audio".
      const drmNames: string[] = []

      // ZIPs are unpacked right here in the page; their audio and images join
      // the drop as if they'd been dropped loose.
      const zips = accepted.filter(isZipFile)
      if (zips.length > 0) {
        const what = zips.length === 1 ? `"${zips[0].name}"` : `${zips.length} ZIP files`
        const progressId = addNotice(`Unpacking ${what}…`, true)
        const unpacked = await unzipFiles(zips, {
          keep: (name) => ['audio', 'image', 'cue'].includes(classifyName(name)),
          typeOf: guessType,
          onProgress: (done, total) =>
            updateNotice(progressId, `Unpacking ${what}… ${Math.round((done / Math.max(1, total)) * 100)}%`),
        })
        dismissNotice(progressId)
        allFiles.push(...unpacked.files)
        for (const name of unpacked.skipped) (isDrmFile(name) ? drmNames : skippedNonAudio).push(name)
        if (unpacked.failed.length > 0) {
          addNotice(`Couldn't unpack ${formatNameList(unpacked.failed.map((f) => `${f.name} (${f.reason})`))}.`, true)
        }
        if (!folderNameRef.current) folderNameRef.current = unpacked.folderName ?? (zips.length === 1 ? zips[0].name : null)
      }

      const audioFiles: File[] = []
      const imageFiles: File[] = []
      const cueFiles: File[] = []
      // Everything that is neither audio nor a usable image goes in
      // skippedNonAudio (above), reported by name so a folder or ZIP drop never
      // silently swallows a file the user can see.

      for (const file of allFiles) {
        switch (classifyFile(file)) {
          case 'audio': audioFiles.push(file); break
          case 'image': imageFiles.push(file); break
          case 'cue': cueFiles.push(file); break
          case 'drm': drmNames.push(file.name); break
          default: skippedNonAudio.push(file.name)
        }
      }

      // Cover image routing
      let coverSetThisDrop: File | null = null
      if (imageFiles.length > 0) {
        // A dropped image replaces a cover taken from the audio or an earlier
        // drop, but not one picked in the Cover image section.
        const state = useConversionStore.getState()
        if (state.coverSource === 'user') {
          addNotice('Cover already set. Remove it in the Cover image section first.', true)
        } else {
          const best = pickBestCoverImage(imageFiles)
          // Kept in memory, so changing the file on disk later can't break the conversion.
          const picked = await pickCover(best, `"${best.name}" could not be read as an image and was skipped.`)
          if (picked.ok) {
            coverSetThisDrop = picked.cover
            setCoverFileDrop(picked.cover)
            if (imageFiles.length > 1) {
              const rest = imageFiles.length - 1
              addNotice(`Used "${best.name}" as cover. ${rest} other image${rest > 1 ? 's' : ''} ignored.`)
            }
          } else {
            addNotice(picked.problem, true)
          }
        }
      }

      // Audio file routing
      if (audioFiles.length > 0) {
        const { valid, rejected } = validateFiles(audioFiles)
        if (rejected.length > 0) {
          addNotice(
            `Skipped ${rejected.length} audio file${rejected.length === 1 ? '' : 's'}: ${formatNameList(rejected.map((f) => f.name))}. Supported are ${AUDIO_FORMATS_TEXT}.`,
            true,
          )
        }

        if (valid.length > 0) {
          const wasEmpty = useConversionStore.getState().files.length === 0
          const extractions = await Promise.all(valid.map((f) => extractMetadata(f)))

          // Tags don't always carry a duration, so fall back to the browser's own
          // decoder (fast, no ffmpeg). A file neither can read is broken and would
          // only fail mid-conversion — flag it now instead.
          const durationsMs = await Promise.all(
            valid.map(async (f, i) =>
              extractions[i].durationMs ?? (await probeDurationViaAudioElement(f)),
            ),
          )

          const existing = useConversionStore.getState().files
          const pool: MatchableFile[] = existing.map((f) => ({
            id: f.id,
            name: f.file.name,
            size: f.file.size,
            durationMs: fileSecondsToMs(f.duration),
          }))

          const newFiles: AudioFile[] = []
          const duplicateNames: string[] = []
          const matchedExistingIds: string[] = []
          let firstAcceptedExtraction: ExtractedMetadata | null = null
          let firstAcceptedName = ''

          // An embedded title only works as a chapter name when it's unique
          // across the drop. Many MP3 sets stamp every file with the same
          // album/book title, which would otherwise yield N identical chapters —
          // in that case we fall back to the filename instead.
          const embeddedTitleCounts = new Map<string, number>()
          for (const ex of extractions) {
            const t = ex.chapterTitle?.trim().toLowerCase()
            if (t) embeddedTitleCounts.set(t, (embeddedTitleCounts.get(t) ?? 0) + 1)
          }

          const unreadableNames: string[] = []

          for (let i = 0; i < valid.length; i++) {
            const file = valid[i]
            const extracted = extractions[i]
            const durationMs = durationsMs[i] ?? null
            const candidate = {
              size: file.size,
              durationMs,
              name: file.name,
            }
            const matchId = findDuplicate(candidate, pool)
            if (matchId !== null) {
              duplicateNames.push(file.name)
              matchedExistingIds.push(matchId)
              continue
            }

            const tag = extracted.chapterTitle?.trim()
            const tagIsUnique = !!tag && embeddedTitleCounts.get(tag.toLowerCase()) === 1
            const initialChapterTitle = tagIsUnique ? tag : fileNameToChapterTitle(file.name)
            const newFile: AudioFile = {
              id: crypto.randomUUID(),
              file,
              chapterTitle: initialChapterTitle,
              originalChapterTitle: initialChapterTitle,
              ownChapters: extracted.ownChapters,
              duration: durationMs != null ? durationMs / 1000 : null,
              embeddedAlbum: extracted.title,
              sourceBitrateKbps: extracted.sourceBitrateKbps,
              sourceLossless: extracted.sourceLossless,
              sourceSampleRate: extracted.sourceSampleRate,
              sourceChannels: extracted.sourceChannels,
              sourceCodec: extracted.sourceCodec,
              unreadable: durationMs == null,
            }
            if (durationMs == null) unreadableNames.push(file.name)
            newFiles.push(newFile)
            pool.push({ id: newFile.id, name: file.name, size: file.size, durationMs: candidate.durationMs })
            if (!firstAcceptedExtraction) {
              firstAcceptedExtraction = extracted
              firstAcceptedName = file.name
            }
          }

          // "01 - The Happy Prince" → "The Happy Prince" when the whole drop is
          // numbered like that (LibriVox, most rips). Unreadable files don't count.
          const readable = newFiles.filter((f) => !f.unreadable)
          stripTrackNumbers(readable.map((f) => f.chapterTitle)).forEach((title, i) => {
            readable[i].chapterTitle = title
            readable[i].originalChapterTitle = title
          })

          // A cover in the tags is checked like a dropped one before it is used:
          // one the browser can't decode only failed the conversion at the very
          // end ("The source image could not be decoded"), after the whole encode.
          let autoMetadata = wasEmpty ? firstAcceptedExtraction : null
          if (autoMetadata?.coverFile) {
            const { coverSource } = useConversionStore.getState()
            const wouldUse = coverSource === null || coverSource === 'auto'
            if (wouldUse && !(await isDecodableImage(autoMetadata.coverFile))) {
              autoMetadata = { ...autoMetadata, coverFile: undefined }
              addNotice(`The cover inside "${firstAcceptedName}" couldn't be read, so it was left out. You can add one under Cover image.`, true)
            }
          }

          if (newFiles.length > 0) addFiles(newFiles)
          if (autoMetadata) applyAutoMetadata(autoMetadata)
          if (newFiles.length > 0) applySmartBitrate()

          if (wasEmpty && newFiles.length > 0) {
            // Warm the ffmpeg core now so its one-time download (about 10 MB) overlaps
            // with the user filling in metadata, instead of stalling the first
            // click on Convert.
            void getFFmpeg().catch(() => {})
          }

          if (unreadableNames.length > 0) {
            addNotice(
              `Could not read ${unreadableNames.length} file${unreadableNames.length === 1 ? '' : 's'}: ${formatNameList(unreadableNames)}. ${unreadableNames.length === 1 ? 'It is' : 'They are'} marked in the list — remove ${unreadableNames.length === 1 ? 'it' : 'them'} to convert.`,
              true,
            )
          }

          if (duplicateNames.length > 0) {
            setDuplicateNotice({ fileNames: duplicateNames })
            flashFiles(matchedExistingIds)
          }

          if (folderNameRef.current) {
            // The cover may have been next to the ZIP rather than in it.
            const coverPart = coverSetThisDrop ? ', and a cover image' : ''
            addNotice(
              `Added ${newFiles.length} audio file${newFiles.length !== 1 ? 's' : ''} from "${folderNameRef.current}"${coverPart}.`
            )
          }
        }
      }

      // A cue sheet: its tracks are the chapters of one long file. Kept for the
      // "Add chapters" hint, which opens that tool with them filled in.
      if (cueFiles.length > 0) {
        const [cueFile, ...extra] = cueFiles
        const sheet = parseCue(decodeCueBytes(new Uint8Array(await cueFile.arrayBuffer())))
        if (!sheet) {
          addNotice(`"${cueFile.name}" doesn't list any tracks, so it was skipped.`, true)
        } else if (sheet.files.length > 1) {
          addNotice(
            `"${cueFile.name}" covers ${sheet.files.length} files. Each file already becomes a chapter here; cue sheets for one file are what's supported so far.`,
            true,
          )
        } else {
          setCue({ file: cueFile, sheet })
        }
        if (extra.length > 0) {
          addNotice(`Used "${cueFile.name}"; ${extra.length} other cue sheet${extra.length > 1 ? 's' : ''} ignored.`)
        }
      }

      // Always report non-audio files that were dropped — including when the drop
      // contained nothing else, which previously did nothing at all. An M4B is
      // already an audiobook (often next to the MP3s in a downloaded ZIP), so
      // point to the tools that take one instead of calling it "not audio".
      const m4bs = skippedNonAudio.filter((n) => getExt(n) === '.m4b')
      const others = skippedNonAudio.filter((n) => getExt(n) !== '.m4b')
      if (m4bs.length > 0) {
        addNotice(
          `Skipped ${formatNameList(m4bs)}: ${m4bs.length === 1 ? "it's already an M4B audiobook" : 'they are already M4B audiobooks'}. To change an M4B, use one of the M4B tools:`,
          true,
          M4B_TOOL_LINKS,
        )
      }
      if (drmNames.length > 0) {
        const one = drmNames.length === 1
        addNotice(
          `Skipped ${formatNameList(drmNames)}: ${one ? "it's" : "they're"} copy-protected (DRM), as audiobooks from Audible (.aa, .aax) and the iTunes Store (.m4p) are. No converter can open ${one ? 'it' : 'them'}; use a copy without DRM.`,
          true,
        )
      }
      if (others.length > 0) {
        addNotice(
          `Skipped ${others.length} file${others.length === 1 ? '' : 's'} that ${others.length === 1 ? "isn't" : "aren't"} audio: ${formatNameList(others)}.`,
          true,
        )
      }

      folderNameRef.current = null
    },
    [addFiles, applyAutoMetadata, applySmartBitrate, setDuplicateNotice, flashFiles, setCoverFileDrop, setCue, addNotice, updateNotice, dismissNotice]
  )

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: true,
  })

  const borderClass = isDragActive
    ? 'border-accent-500 bg-accent-50 dark:border-accent-400 dark:bg-accent-950/40'
    : 'border-zinc-300 hover:border-zinc-400 dark:border-zinc-700 dark:hover:border-zinc-600'

  return (
    <div>
      <div
        {...getRootProps()}
        id="dropzone"
        role="button"
        onDropCapture={captureDropInfo}
        aria-label="Drop audio files and cover image here, or press Enter to browse"
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${borderClass}`}
      >
        {/* accept filters only the click-to-browse dialog; drag-drop still
            delivers everything so the skip/classify notices keep working. */}
        <input
          {...getInputProps()}
          aria-label="Choose audio files and a cover image"
          accept={`${AUDIO_ACCEPT},${IMAGE_ACCEPT},.cue,.zip,application/zip`}
        />
        <Upload size={32} className="text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
        <p className="mt-3 text-base font-medium text-zinc-800 dark:text-zinc-100">
          {isDragActive ? 'Drop your files here' : <DropPrompt mouse="Drop audio files + cover image, or click to browse" touch="Tap to choose audio files and a cover image" />}
        </p>
        <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
          {AUDIO_FORMATS_LABEL} · JPG · PNG · CUE · ZIP
        </p>
      </div>
      {/* Outside the zone, so it isn't read out as part of the button. */}
      <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-xs text-zinc-600 dark:text-zinc-400">
        <Lock size={12} className="shrink-0" aria-hidden="true" />
        <span>Your files never leave your browser: nothing is uploaded.</span>
      </p>

      {notices.map((n) => (
        <div
          key={n.id}
          role="alert"
          className="mt-2 flex items-center justify-between gap-2 rounded-md bg-zinc-100 px-3 py-1.5 text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
        >
          <span>
            {n.message}
            {n.links?.map((l, i) => (
              <span key={l.href}>
                {i === 0 ? ' ' : ' · '}
                <Link
                  href={l.href}
                  className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400 dark:hover:text-accent-300"
                >
                  {l.label}
                </Link>
              </span>
            ))}
          </span>
          <button
            type="button"
            onClick={() => dismissNotice(n.id)}
            aria-label="Dismiss"
            className="shrink-0 rounded p-0.5 hover:text-zinc-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:hover:text-zinc-100"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}

      {isEmpty && (
        <div className="mt-4 rounded-md border border-dashed border-zinc-200 bg-zinc-50/60 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
          <p className="text-zinc-700 dark:text-zinc-300">
            <span className="font-medium text-zinc-900 dark:text-zinc-100">New here?</span>{' '}
            M4B is the audiobook format Apple Books, Plex, and most modern players recognise: chapters,
            cover art, and resume position in one tagged file. Drop your audio in and you&apos;ll get
            back a single M4B with chapters at every file boundary. Is your book one long file?{' '}
            <Link
              href="/add-chapters-to-mp3"
              className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400 dark:hover:text-accent-300"
            >
              Add chapters
            </Link>{' '}
            puts them at the pauses.
          </p>
          <ul className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
            <li className="flex items-center gap-2">
              <Bookmark size={14} className="shrink-0 text-accent-600 dark:text-accent-400" aria-hidden="true" />
              <span>One chapter per file, or the chapters a file already has inside</span>
            </li>
            <li className="flex items-center gap-2">
              <ImageIcon size={14} className="shrink-0 text-accent-600 dark:text-accent-400" aria-hidden="true" />
              <span>Optional cover art, embedded at up to 1200×1200</span>
            </li>
            <li className="flex items-center gap-2">
              <BookOpen size={14} className="shrink-0 text-accent-600 dark:text-accent-400" aria-hidden="true" />
              <span>
                More detail on the{' '}
                <Link
                  href="/faq"
                  className="text-accent-700 underline hover:text-accent-800 dark:text-accent-400 dark:hover:text-accent-300"
                >
                  FAQ page
                </Link>
              </span>
            </li>
          </ul>
        </div>
      )}
    </div>
  )
}
