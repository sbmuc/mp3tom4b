import { AlertTriangle } from 'lucide-react'
import { LIKELY_TOO_LONG_SEC } from '@/lib/audio/bitrate'

/**
 * Said before a run when the book is longer than a browser can put together
 * (LIKELY_TOO_LONG_SEC), so nobody waits for a run that stops partway.
 * `advice` is what the tool can do instead, if anything.
 */
export default function TooLongWarning({ durationSec, advice }: { durationSec: number; advice?: string }) {
  if (!(durationSec > LIKELY_TOO_LONG_SEC)) return null
  return (
    <div
      role="status"
      className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>
        At {Math.round(durationSec / 3600)} hours this audiobook is longer than a browser can put together (books up to
        about {Math.round(LIKELY_TOO_LONG_SEC / 3600)} hours work), so it may stop partway, whatever the bitrate.
        {advice ? ` ${advice}` : ''}
      </p>
    </div>
  )
}
