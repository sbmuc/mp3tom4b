'use client'

import { useRef } from 'react'
import { Loader2, Wand2, X } from 'lucide-react'
import { trackEvent, trackFailure } from '@/lib/analytics'
import { unreadableNow } from '@/lib/audio/validate'
import { keptKbps } from '@/lib/audio/bitrate'
import { bookChapters, placedChapters } from '@/lib/audio/ownChapters'
import { resetFFmpegAfterFailure } from '@/lib/ffmpeg/client'
import { convertToM4B } from '@/lib/ffmpeg/convert'
import { editM4B } from '@/lib/ffmpeg/editM4b'
import { failureReason } from '@/lib/ffmpeg/errors'
import { isValidYear } from '@/lib/audio/year'
import { buildKey, useConversionStore, type ConversionStore, type LastBuild } from '@/lib/store/conversionStore'
import { inputsChanged, useRunInputs } from '@/lib/hooks/useRunInputs'
import { isWorking } from '@/lib/progress'
import ChangedNote from '@/components/ChangedNote'

/** Bring the first row that can't be read into view, with focus on its remove button. */
function focusUnreadableRow() {
  // The drop zone sits at the top of the page, so the row could be out of view.
  const row = document.querySelector<HTMLElement>('[data-unreadable]')
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  row?.querySelector<HTMLElement>('[data-remove-file]')?.focus({ preventScroll: true })
}

/** What goes into the M4B: the audio first, then what "Update M4B" can put on it. */
function inputsOf(s: Pick<ConversionStore, 'files' | 'chapterMode' | 'metadata' | 'coverFile' | 'bitrate' | 'mono'>) {
  return [
    buildKey(s.files, s.bitrate, s.mono),
    JSON.stringify(bookChapters(s.files, s.chapterMode).map((c) => c.title)),
    JSON.stringify(s.metadata),
    s.coverFile,
  ]
}

export default function ConvertButton() {
  const files = useConversionStore((s) => s.files)
  const metadata = useConversionStore((s) => s.metadata)
  const coverFile = useConversionStore((s) => s.coverFile)
  const bitrate = useConversionStore((s) => s.bitrate)
  const mono = useConversionStore((s) => s.mono)
  const chapterMode = useConversionStore((s) => s.chapterMode)
  const progress = useConversionStore((s) => s.progress)
  const setProgress = useConversionStore((s) => s.setProgress)
  const setOutputBlob = useConversionStore((s) => s.setOutputBlob)
  const startConversion = useConversionStore((s) => s.startConversion)
  const cancelConversion = useConversionStore((s) => s.cancelConversion)
  const setSubmitAttempted = useConversionStore((s) => s.setSubmitAttempted)
  const lastBuild = useConversionStore((s) => s.lastBuild)
  const setLastBuild = useConversionStore((s) => s.setLastBuild)
  const setShortChapters = useConversionStore((s) => s.setShortChapters)
  const setKeptKbps = useConversionStore((s) => s.setKeptKbps)
  const markChangedOnDisk = useConversionStore((s) => s.markChangedOnDisk)

  // Set while the files are checked before a run, so a second click can't start another.
  const startingRef = useRef(false)

  /**
   * Flag the files that were changed, moved or deleted on disk since they were
   * added. True when there were any: the rows say so, and converting waits
   * until they're removed.
   */
  const flagChangedFiles = async (): Promise<boolean> => {
    const gone = await unreadableNow(files)
    if (gone.length === 0) return false
    markChangedOnDisk(gone)
    // After React has drawn the flagged rows.
    requestAnimationFrame(focusUnreadableRow)
    return true
  }

  const titleOk = metadata.title.trim().length > 0
  const authorOk = metadata.author.trim().length > 0
  const filesOk = files.length > 0
  // A file we couldn't read at drop time would only fail mid-conversion, after
  // the user has already waited — block until it's removed.
  const unreadableCount = files.filter((f) => f.unreadable).length
  const readableOk = unreadableCount === 0
  const isRunning = isWorking(progress.status)
  // Same files, order, bitrate and channels as the last M4B: only chapters,
  // tags or the cover changed, and they go onto that M4B without encoding again.
  const canUpdate = lastBuild != null && lastBuild.key === buildKey(files, bitrate, mono)
  const inputs = inputsOf({ files, chapterMode, metadata, coverFile, bitrate, mono })
  const { startRun, startedWith, changed } = useRunInputs('', inputs)
  // The form shows the year's error; this keeps a wrong one out of the file.
  const yearOk = isValidYear(metadata.year)
  const invalid = !filesOk || !titleOk || !authorOk || !readableOk || !yearOk

  const missing: string[] = []
  if (!filesOk) missing.push('add at least one audio file')
  if (!readableOk) {
    missing.push(`remove ${unreadableCount} file${unreadableCount === 1 ? '' : 's'} that can't be used`)
  }
  if (!titleOk) missing.push('enter a title')
  if (!authorOk) missing.push('enter an author')
  if (!yearOk) missing.push('fix the year (4 digits, or empty)')

  /**
   * Show the M4B a run made. The page can be changed during the run; then the
   * M4B says so, and is only kept for "Update M4B" while its audio is the same.
   */
  const finish = (build: LastBuild) => {
    const now = inputsOf(useConversionStore.getState())
    setOutputBlob(build.blob, inputsChanged(inputs, now) ? metadata : null)
    setLastBuild(build.key === now[0] ? build : null)
  }

  /**
   * Put the current chapters, tags and cover on the last M4B: a remux with the
   * audio copied, as the editor does, so it takes a moment instead of a
   * whole encode. The files, and the chapters inside them, stay where they
   * are in it. `run` is this run's signal, as in handleClick.
   */
  const updateLastBuild = async (build: LastBuild, run: AbortSignal) => {
    const startedAt = Date.now()
    try {
      const blob = await editM4B({
        file: new File([build.blob], 'converted.m4b', { type: 'audio/mp4' }),
        chapters: placedChapters(files, chapterMode, build.placed),
        metadata,
        cover: coverFile === build.cover ? { mode: 'keep' } : coverFile ? { mode: 'replace', file: coverFile } : { mode: 'remove' },
        durationMs: build.durationMs,
        onProgress: (p) => {
          if (run.aborted) return
          setProgress(p.status === 'muxing' ? { ...p, label: 'Updating chapters, tags and cover (no re-encoding)…' } : p)
        },
      })
      if (run.aborted) return
      finish({ ...build, blob, cover: coverFile })
      trackEvent('conversion_updated', {
        fileCount: files.length,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      })
    } catch (err) {
      if (!run.aborted) {
        trackFailure('convert', err, { quickUpdate: true, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
        resetFFmpegAfterFailure()
        // The next try converts from scratch. Kept, the button stayed "Update
        // M4B" and failed the same way again (seen twice in a row in Safari).
        setLastBuild(null)
      }
    }
  }

  const handleClick = async () => {
    if (isRunning || startingRef.current) return
    if (invalid) {
      // Reveal hidden form errors and move focus to the first missing field
      // so screen-reader users get an immediate, clear signal.
      setSubmitAttempted(true)
      if (!filesOk) {
        const zone = document.getElementById('dropzone')
        zone?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        zone?.focus({ preventScroll: true })
      } else if (!readableOk) {
        // The row says what's wrong and its remove button fixes it.
        focusUnreadableRow()
      } else if (!titleOk) {
        document.getElementById('md-title')?.focus()
      } else if (!authorOk) {
        document.getElementById('md-author')?.focus()
      } else if (!yearOk) {
        document.getElementById('md-year')?.focus()
      }
      return
    }

    // A file changed, moved or deleted on disk since it was added would fail
    // the run partway; found now, its row says so and nothing starts. (An
    // update works on the last M4B, not on these files.)
    if (!(canUpdate && lastBuild)) {
      startingRef.current = true
      try {
        if (await flagChangedFiles()) {
          setSubmitAttempted(true)
          return
        }
      } finally {
        startingRef.current = false
      }
    }

    // Tells the end of a cancelled run from a failure, also when another page
    // was opened meanwhile, and whatever was started since.
    const run = startConversion()
    setOutputBlob(null)
    startRun()
    if (canUpdate && lastBuild) {
      await updateLastBuild(lastBuild, run)
      return
    }
    // Let go of the previous M4B before encoding: a big book shouldn't be
    // held twice at the moment memory is tightest.
    setLastBuild(null)
    setShortChapters([])
    setKeptKbps(null)
    const startedAt = Date.now()
    const chapters = bookChapters(files, chapterMode)
    const shape = {
      fileCount: files.length,
      chapterCount: chapters.length,
      // How many of those the files had inside them.
      ownChapters: chapters.filter((c) => c.own !== null).length,
      bitrateKbps: bitrate,
      mono,
      audioDurationSec: Math.round(files.reduce((acc, f) => acc + (f.duration ?? 0), 0)),
    }
    try {
      const result = await convertToM4B({
        files,
        metadata,
        coverFile,
        bitrate,
        mono,
        chapterMode,
        onProgress: (p) => {
          // Drop progress events that arrive after a cancel — the store already
          // reset to idle and we don't want an error flash from the dying workers.
          if (!run.aborted) setProgress(p)
        },
        signal: run,
      })
      if (run.aborted) return
      const blob = result.blob
      setShortChapters(result.shortChapters)
      setKeptKbps(result.copied ? keptKbps(files) : null)
      finish({
        blob,
        key: buildKey(files, bitrate, mono),
        placed: result.placed,
        durationMs: result.durationMs,
        cover: coverFile,
      })

      // Funnel telemetry: how often does a landed visitor finish a conversion?
      // Anonymous and cookieless (see lib/analytics.ts): no file content, only
      // aggregate shape metrics.
      trackEvent('conversion_completed', {
        ...shape,
        genre: metadata.genre,
        outputMb: Math.round((blob.size / (1024 * 1024)) * 10) / 10,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
        hasCover: coverFile != null,
        hasDescription: metadata.description.trim() !== '',
        hasSeries: metadata.series.trim() !== '',
        shortChapters: result.shortChapters.length,
      })
    } catch (err) {
      // Errors are surfaced via the onProgress 'error' event above.
      // User input is preserved for retry.
      if (!run.aborted) {
        trackFailure('convert', err, { ...shape, elapsedSec: Math.round((Date.now() - startedAt) / 1000) })
        resetFFmpegAfterFailure()
        // Show which file it was, next to the message that says to add it again.
        if (failureReason(err) === 'source_moved') await flagChangedFiles()
      }
    }
  }

  return (
    <>
      <div className="mt-6 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleClick}
            // Intentionally not `disabled`: keep the button clickable so a click
            // on an "almost-ready" form reveals errors and focuses the missing
            // field instead of silently doing nothing. Visually dimmed when not
            // ready, but still announced as a button to assistive tech.
            aria-disabled={invalid || isRunning || undefined}
            aria-describedby={invalid && !isRunning ? 'convert-help' : undefined}
            className={`inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              invalid || isRunning
                ? 'bg-accent-600/50 hover:bg-accent-600/60 dark:bg-accent-700/50 cursor-not-allowed'
                : 'bg-accent-600 hover:bg-accent-700'
            }`}
          >
            {isRunning ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Wand2 size={16} aria-hidden="true" />
            )}
            {isRunning ? (canUpdate ? 'Updating…' : 'Converting…') : canUpdate ? 'Update M4B' : 'Convert to M4B'}
          </button>
          {isRunning && (
            <button
              type="button"
              onClick={cancelConversion}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm font-medium text-zinc-700 shadow-sm transition-colors hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <X size={14} aria-hidden="true" />
              Cancel
            </button>
          )}
        </div>
        {invalid && !isRunning && missing.length > 0 && (
          <p id="convert-help" className="text-xs text-zinc-500 dark:text-zinc-400">
            To enable: {missing.join(', ')}.
          </p>
        )}
      </div>
      {isRunning && changed && (
        <ChangedNote
          running
          // Only the audio itself has to be encoded again.
          meanwhile={
            startedWith?.[0] === inputs[0]
              ? "Once it's done, “Update M4B” puts them in, without encoding the audio again."
              : undefined
          }
          again={null}
        />
      )}
    </>
  )
}
