'use client'

import type { KeyboardEvent } from 'react'
import { GripVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useConversionStore } from '@/lib/store/conversionStore'
import { fileNameToChapterTitle, formatBytes, formatDuration } from '@/lib/audio/format'
import type { AudioFile } from '@/types'

interface Props {
  file: AudioFile
  index: number
}

const CHAPTER_INPUT_ATTR = 'data-chapter-input'

/** A row whose file was read at drop time but not any more (`changedOnDisk`). */
const CHANGED_ON_DISK = 'Changed, moved or deleted since you added it — remove it and add it again'

function focusChapterInput(targetIndex: number): boolean {
  const el = document.querySelector<HTMLInputElement>(
    `[${CHAPTER_INPUT_ATTR}="${targetIndex}"]`
  )
  if (!el) return false
  el.focus()
  el.select()
  return true
}

export default function FileListItem({ file, index }: Props) {
  const updateChapterTitle = useConversionStore((s) => s.updateChapterTitle)
  const removeFile = useConversionStore((s) => s.removeFile)
  const isFlashing = useConversionStore((s) => s.flashingIds.has(file.id))

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: file.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  const isModified = file.chapterTitle !== file.originalChapterTitle
  // Show the raw filename underneath when the chapter title isn't simply the
  // filename (i.e. it came from an embedded tag or was edited), so the user can
  // still tell which file is which.
  const showFilename = file.chapterTitle.trim() !== fileNameToChapterTitle(file.file.name)
  const durationText = file.duration != null ? formatDuration(file.duration) : '–'

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      if (focusChapterInput(index + 1)) e.preventDefault()
    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      if (focusChapterInput(index - 1)) e.preventDefault()
    }
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-unreadable={file.unreadable || undefined}
      className={`flex items-center gap-1.5 rounded-lg border bg-zinc-50 px-2 py-2 sm:gap-3 sm:px-3 dark:bg-zinc-900 ${
        file.unreadable
          ? 'border-rose-300 dark:border-rose-800'
          : 'border-zinc-200 dark:border-zinc-800'
      } ${isDragging ? 'ring-2 ring-accent-500 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : ''} ${
        isFlashing ? 'animate-flash' : ''
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${file.chapterTitle}`}
        className="flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded text-zinc-500 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 active:cursor-grabbing dark:text-zinc-500 dark:hover:text-zinc-200"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>

      <span className="w-5 shrink-0 text-right font-mono text-xs text-zinc-500 sm:w-6 dark:text-zinc-400">
        {index + 1}.
      </span>

      <div className="group/title min-w-0 flex-1">
        <div className="relative flex items-center">
          <input
            type="text"
            value={file.chapterTitle}
            onChange={(e) => updateChapterTitle(file.id, e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Chapter title"
            title="Click to rename this chapter"
            {...{ [CHAPTER_INPUT_ATTR]: index }}
            className="w-full rounded border border-transparent bg-transparent py-1 pl-2 pr-7 text-sm text-zinc-900 hover:border-zinc-300 focus:border-accent-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent-500/30 dark:text-zinc-100 dark:hover:border-zinc-700 dark:focus:border-accent-400 dark:focus:bg-zinc-950"
          />
          <Pencil
            size={12}
            aria-hidden="true"
            className="pointer-events-none absolute right-2 text-zinc-300 opacity-60 transition-opacity group-hover/title:opacity-100 group-focus-within/title:opacity-0 dark:text-zinc-600"
          />
        </div>
        {file.unreadable ? (
          <p
            className="truncate px-2 pt-0.5 text-[11px] leading-tight text-rose-600 dark:text-rose-400"
            title={file.changedOnDisk ? CHANGED_ON_DISK : undefined}
          >
            {file.changedOnDisk ? CHANGED_ON_DISK : 'Could not read this file — remove it to convert'}
          </p>
        ) : (
          // On a phone the duration sits here instead of in its own column,
          // which left the title about ten characters.
          <p
            className={`truncate px-2 pt-0.5 font-mono text-[11px] leading-tight text-zinc-500 dark:text-zinc-400 ${showFilename ? '' : 'sm:hidden'}`}
            title={showFilename ? file.file.name : undefined}
          >
            <span className="sm:hidden">
              {durationText}
              {showFilename ? ' · ' : ''}
            </span>
            {showFilename && file.file.name}
          </p>
        )}
      </div>

      {isModified && (
        <button
          type="button"
          onClick={() => updateChapterTitle(file.id, file.originalChapterTitle)}
          aria-label="Reset chapter title"
          title={`Reset to "${file.originalChapterTitle}"`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:text-zinc-500 dark:hover:text-zinc-200"
        >
          <RotateCcw size={14} aria-hidden="true" />
        </button>
      )}

      <span className="hidden shrink-0 font-mono text-xs text-zinc-500 sm:inline dark:text-zinc-400">
        {formatBytes(file.file.size)}
      </span>

      <span className="hidden w-14 shrink-0 text-right font-mono text-xs text-zinc-500 sm:block dark:text-zinc-400">
        {durationText}
      </span>

      <button
        type="button"
        onClick={() => removeFile(file.id)}
        data-remove-file
        aria-label={`Remove ${file.chapterTitle}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:text-zinc-500 dark:hover:text-rose-400"
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </li>
  )
}
