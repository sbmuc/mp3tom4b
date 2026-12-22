'use client'

import { useConversionStore } from '@/lib/store/conversionStore'
import type { ChapterMode } from '@/types'

/**
 * Files with chapters inside: keep those, or make one chapter of each file, as
 * for files without any. Worded as the merger's choice. Kept unless changed:
 * they were dropped without a word before, and only the user knows whether
 * they matter (a podcast can be better off with one chapter per episode).
 */
export default function ChapterModeChoice({ disabled }: { disabled: boolean }) {
  const files = useConversionStore((s) => s.files)
  const mode = useConversionStore((s) => s.chapterMode)
  const setMode = useConversionStore((s) => s.setChapterMode)

  const inside = files.flatMap((f) => (f.ownChapters ? [f.ownChapters.length] : []))
  if (inside.length === 0) return null
  const count = inside.reduce((a, b) => a + b, 0)
  const one = files.length === 1
  const all = inside.length === files.length

  const options: Array<{ value: ChapterMode; label: string }> = [
    { value: 'keep', label: one ? 'Keep them' : "Keep each file's own chapters" },
    { value: 'perFile', label: one ? 'One chapter for the whole file' : 'One chapter per file' },
  ]

  return (
    <fieldset
      disabled={disabled}
      className="mb-3 rounded-md border border-zinc-200 bg-white p-3 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
    >
      <legend className="float-left mb-2 w-full font-medium text-zinc-900 dark:text-zinc-100">
        {one
          ? `This file has ${count} chapters inside.`
          : all
            ? `Your files have chapters inside: ${count} in total.`
            : inside.length === 1
              ? `1 of your ${files.length} files has ${count} chapters inside.`
              : `${inside.length} of your ${files.length} files have chapters inside: ${count} in total.`}
      </legend>
      <div className="clear-both flex flex-wrap gap-x-6 gap-y-2">
        {options.map(({ value, label }) => (
          <label key={value} className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="convert-chapter-mode"
              checked={mode === value}
              onChange={() => setMode(value)}
              className="accent-accent-600"
            />
            {label}
          </label>
        ))}
      </div>
      {!all && mode === 'keep' && (
        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
          {files.length - inside.length === 1 ? 'The other file becomes' : 'The other files each become'} one chapter.
        </p>
      )}
    </fieldset>
  )
}
