'use client'

import { useId } from 'react'
import { monoTreble } from '@/lib/audio/bitrate'
import type { Bitrate } from '@/types'

/**
 * "Mono": one channel instead of two, for the tools that encode a book. Off
 * unless picked, because a full-cast book or one with music can be real
 * stereo, and only the user knows. Where it keeps more treble it says so.
 */
export default function MonoOption({
  checked,
  onChange,
  bitrate,
  sampleRate,
  joinedAsIs = false,
}: {
  checked: boolean
  onChange: (mono: boolean) => void
  bitrate: Bitrate
  /** The M4B's sample rate in Hz. */
  sampleRate: number
  /** The files are joined without re-encoding unless this is picked. */
  joinedAsIs?: boolean
}) {
  const hintId = useId()
  const treble = monoTreble(bitrate, sampleRate)
  const hint = joinedAsIs
    ? 'Your files would be re-encoded for this, instead of joined as they are.'
    : treble
      ? `For a book read by one voice, mono is the better use of ${bitrate} kbps: it keeps high tones up to about ${treble.mono} kHz, where stereo stops at about ${treble.stereo} kHz. Keep stereo for music or a full cast.`
      : 'Fine for a book read by one voice. Keep stereo for music or a full cast.'

  return (
    <label
      className={`mt-3 flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors ${
        checked
          ? 'border-accent-500 bg-accent-50 dark:border-accent-400 dark:bg-accent-950/40'
          : 'border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label="Mono"
        aria-describedby={hintId}
        className="mt-0.5 h-4 w-4 shrink-0 accent-accent-600"
      />
      <span id={hintId} className="flex-1 text-sm text-zinc-600 dark:text-zinc-400">
        <span className="font-medium text-zinc-900 dark:text-zinc-100">Mono</span>
        <span className="ml-2">· left and right mixed into one channel, about the same size</span>
        <span className="mt-1 block text-xs">{hint}</span>
      </span>
    </label>
  )
}
