'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Download, RotateCcw } from 'lucide-react'
import { buildKey, useConversionStore } from '@/lib/store/conversionStore'
import { formatBytes, formatDuration } from '@/lib/audio/format'
import type { ShortChapter } from '@/types'
import OutputPreview from '@/components/OutputPreview'
import WhereToListen from '@/components/WhereToListen'
import EditResultButton from '@/components/EditResultButton'
import ChangedNote from '@/components/ChangedNote'
import { safeFileName } from '@/lib/format/fileName'

function ensureM4bExtension(name: string): string {
  return /\.m4b$/i.test(name) ? name : `${name}.m4b`
}

/** "“Half damaged” is 0:15 of 0:30", the first few, then how many more. */
function shortChapterText(short: ShortChapter[]): string {
  const named = short
    .slice(0, 3)
    .map((c) => `“${c.title}” is ${formatDuration(c.gotSec)} of ${formatDuration(c.expectedSec)}`)
  const more = short.length > 3 ? `, and ${short.length - 3} more` : ''
  const which = short.length === 1 ? 'One chapter came out shorter than its file' : `${short.length} chapters came out shorter than their files`
  return `${which}: ${named.join('; ')}${more}. Part of ${short.length === 1 ? 'that file' : 'those files'} couldn't be read, so ${short.length === 1 ? 'it' : 'they'} may be damaged. Listen to ${short.length === 1 ? 'it' : 'them'} in the preview below, or try another copy.`
}

export default function DownloadCard() {
  const outputBlob = useConversionStore((s) => s.outputBlob)
  const madeWith = useConversionStore((s) => s.outputMadeWith)
  const metadata = useConversionStore((s) => s.outputMadeWith ?? s.metadata)
  const fileCount = useConversionStore((s) => s.files.length)
  const reset = useConversionStore((s) => s.reset)
  const shortChapters = useConversionStore((s) => s.shortChapters)
  const keptKbps = useConversionStore((s) => s.keptKbps)
  // Only chapters, tags or the cover changed since the last M4B (ConvertButton).
  const canUpdate = useConversionStore((s) => s.lastBuild != null && s.lastBuild.key === buildKey(s.files, s.bitrate, s.mono))
  const [url, setUrl] = useState<string | null>(null)
  const [override, setOverride] = useState<string>('')
  const [downloaded, setDownloaded] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  // Editing anything after a conversion clears the result, so the card would
  // otherwise vanish with no explanation. Remember that there *was* one.
  const [stale, setStale] = useState(false)
  const hadOutputRef = useRef(false)

  useEffect(() => {
    if (!outputBlob) {
      setUrl(null)
      setOverride('')
      setDownloaded(false)
      setShowConfirm(false)
      if (hadOutputRef.current) setStale(true)
      return
    }
    hadOutputRef.current = true
    setStale(false)
    const objectUrl = URL.createObjectURL(outputBlob)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [outputBlob])

  // "Start over" empties the list — nothing to explain any more.
  useEffect(() => {
    if (fileCount === 0) {
      hadOutputRef.current = false
      setStale(false)
    }
  }, [fileCount])

  if (!outputBlob || !url) {
    if (!stale) return null
    return (
      <div
        role="status"
        className="mt-6 flex items-start gap-2 rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
      >
        <RotateCcw size={16} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden="true" />
        <span>
          {canUpdate
            ? 'You changed chapters, tags or the cover. Update the M4B to put them on it: it takes a moment, without encoding the audio again.'
            : 'Your settings changed, so the previous download no longer matches. Convert again to get an updated audiobook.'}
        </span>
      </div>
    )
  }

  const safeAuthor = safeFileName(metadata.author) || 'Unknown Author'
  const safeTitle = safeFileName(metadata.title) || 'Untitled'
  const autoFilename = `${safeAuthor} - ${safeTitle}.m4b`

  const overrideTrimmed = override.trim()
  const resolved = overrideTrimmed
    ? ensureM4bExtension(safeFileName(overrideTrimmed, 150) || autoFilename)
    : autoFilename
  const isCustom = overrideTrimmed.length > 0 && resolved !== autoFilename

  return (
    <div
      className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/30"
    >
      <div className="flex items-start gap-3" role="status">
        <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        <div className="flex-1">
          <p className="font-semibold text-emerald-900 dark:text-emerald-100">
            Your audiobook is ready
          </p>
          <p className="mt-0.5 font-mono text-xs text-emerald-700 dark:text-emerald-300">
            {resolved} · {formatBytes(outputBlob.size)}
          </p>
          {keptKbps != null && (
            <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-200">
              Joined without re-encoding: your files were AAC already, so the M4B keeps their bitrate (about{' '}
              {keptKbps} kbps), with nothing lost.
            </p>
          )}
        </div>
      </div>

      {madeWith && (
        <ChangedNote
          running={false}
          again={
            canUpdate
              ? '“Update M4B” puts them in, without encoding the audio again.'
              : 'Convert again to include them.'
          }
        />
      )}

      {shortChapters.length > 0 && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>{shortChapterText(shortChapters)}</p>
        </div>
      )}

      <div className="mt-3">
        <label
          htmlFor="output-filename"
          className="block text-xs font-medium text-emerald-900 dark:text-emerald-100"
        >
          Filename <span className="font-normal text-emerald-700/70 dark:text-emerald-300/70">(optional)</span>
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input
            id="output-filename"
            type="text"
            value={override}
            onChange={(e) => setOverride(e.target.value)}
            placeholder={autoFilename}
            className="min-w-0 flex-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-emerald-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400"
          />
          {isCustom && (
            <button
              type="button"
              onClick={() => setOverride('')}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-800 dark:bg-zinc-950 dark:text-emerald-200 dark:hover:bg-zinc-900"
            >
              <RotateCcw size={12} aria-hidden="true" />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {downloaded ? (
          <a
            href={url}
            download={resolved}
            onClick={() => setDownloaded(true)}
            className="inline-flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
          >
            <Check size={16} aria-hidden="true" />
            Downloaded ✓
          </a>
        ) : (
          <a
            href={url}
            download={resolved}
            onClick={() => setDownloaded(true)}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Download size={16} aria-hidden="true" />
            Download M4B
          </a>
        )}
        <button
          type="button"
          onClick={() => setShowConfirm(true)}
          className="inline-flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <RotateCcw size={14} aria-hidden="true" />
          Start over
        </button>
        <EditResultButton blob={outputBlob} fileName={resolved} />
      </div>

      {showConfirm && (
        <div className="mt-3 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900">
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Start a new conversion?</p>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">Your current files and settings will be cleared.</p>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              Start Over
            </button>
            <button
              type="button"
              onClick={() => setShowConfirm(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <WhereToListen />
      <OutputPreview file={outputBlob} fileName={resolved} />
    </div>
  )
}
