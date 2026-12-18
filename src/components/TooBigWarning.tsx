import { AlertTriangle } from 'lucide-react'
import { LIKELY_TOO_BIG_BYTES } from '@/lib/audio/bitrate'

/**
 * Said before a run when the finished book will be bigger than a browser can
 * usually hold (LIKELY_TOO_BIG_BYTES), so nobody waits for a run that fails
 * at the end: a 72-hour merge of 2.3 GB did, in Firefox (Dec 2026). `advice`
 * is what the tool can do instead.
 */
export default function TooBigWarning({ bytes, advice }: { bytes: number; advice?: string }) {
  if (!(bytes > LIKELY_TOO_BIG_BYTES)) return null
  const gb = (bytes / (1024 * 1024 * 1024)).toFixed(1)
  const limit = Math.round(LIKELY_TOO_BIG_BYTES / (1024 * 1024 * 1024))
  return (
    <div
      role="status"
      className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>
        At about {gb} GB this audiobook is bigger than a browser can usually hold (books up to about {limit} GB
        work), so it may fail at the end.
        {advice ? ` ${advice}` : ''}
      </p>
    </div>
  )
}
