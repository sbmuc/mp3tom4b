'use client'

import { useId, useState, type KeyboardEvent } from 'react'
import { ChevronRight, GripVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useConversionStore } from '@/lib/store/conversionStore'
import { formatClock } from '@/lib/audio/chapterList'
import { fileNameToChapterTitle, formatBytes, formatDuration } from '@/lib/audio/format'
import type { BookChapter } from '@/lib/audio/ownChapters'
import type { AudioFile } from '@/types'

interface Props {
  file: AudioFile
  index: number
  /** The chapters inside the file, when the book keeps them; null when the file is one chapter. */
  own: BookChapter[] | null
  /** The number of its first chapter in the book. */
  firstNumber: number
  /** Being converted: the file stays, and stays where it is. */
  busy: boolean
}

/** A row whose file was read at drop time but not any more (`changedOnDisk`). */
const CHANGED_ON_DISK = 'Changed, moved or deleted since you added it — remove it and add it again'

/** Go to the title above (-1) or below (1) this one; false when there is none. */
function focusNextTitle(from: HTMLInputElement, step: 1 | -1): boolean {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>('[data-chapter-input]'))
  const next = all[all.indexOf(from) + step]
  if (!next) return false
  next.focus()
  next.select()
  return true
}

function handleTitleKeys(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
    if (focusNextTitle(e.currentTarget, 1)) e.preventDefault()
  } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
    if (focusNextTitle(e.currentTarget, -1)) e.preventDefault()
  }
}

const titleInput =
  'w-full rounded border border-transparent bg-transparent py-1 pl-2 pr-7 text-sm text-zinc-900 hover:border-zinc-300 focus:border-accent-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent-500/30 dark:text-zinc-100 dark:hover:border-zinc-700 dark:focus:border-accent-400 dark:focus:bg-zinc-950'

export default function FileListItem({ file, index, own, firstNumber, busy }: Props) {
  const updateChapterTitle = useConversionStore((s) => s.updateChapterTitle)
  const setChapterTitles = useConversionStore((s) => s.setChapterTitles)
  const removeFile = useConversionStore((s) => s.removeFile)
  const isFlashing = useConversionStore((s) => s.flashingIds.has(file.id))
  const [open, setOpen] = useState(false)
  const listId = useId()

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: file.id, disabled: busy })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  // What the row is called: its chapter, or the file when that holds several.
  const name = own ? file.file.name : file.chapterTitle
  const isModified = !own && file.chapterTitle !== file.originalChapterTitle
  // Show the raw filename underneath when the chapter title isn't simply the
  // filename (i.e. it came from an embedded tag or was edited), so the user can
  // still tell which file is which.
  const showFilename = file.chapterTitle.trim() !== fileNameToChapterTitle(file.file.name)
  const durationText = file.duration != null ? formatDuration(file.duration) : '–'

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-unreadable={file.unreadable || undefined}
      className={`rounded-lg border bg-zinc-50 px-2 py-2 sm:px-3 dark:bg-zinc-900 ${
        file.unreadable
          ? 'border-rose-300 dark:border-rose-800'
          : 'border-zinc-200 dark:border-zinc-800'
      } ${isDragging ? 'ring-2 ring-accent-500 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950' : ''} ${
        isFlashing ? 'animate-flash' : ''
      }`}
    >
      <div className="flex items-center gap-1.5 sm:gap-3">
        <button
          type="button"
          {...attributes}
          {...listeners}
          disabled={busy}
          aria-label={`Reorder ${name}`}
          className="flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded text-zinc-500 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-500 dark:hover:text-zinc-200"
        >
          <GripVertical size={18} aria-hidden="true" />
        </button>

        <span className="w-5 shrink-0 text-right font-mono text-xs text-zinc-500 sm:w-6 dark:text-zinc-400">
          {index + 1}.
        </span>

        <div className="group/title min-w-0 flex-1">
          {own ? (
            <p className="truncate px-2 py-1 text-sm text-zinc-900 dark:text-zinc-100" title={file.file.name}>
              {file.file.name}
            </p>
          ) : (
            <div className="relative flex items-center">
              <input
                type="text"
                value={file.chapterTitle}
                onChange={(e) => updateChapterTitle(file.id, e.target.value)}
                onKeyDown={handleTitleKeys}
                aria-label="Chapter title"
                title="Click to rename this chapter"
                data-chapter-input
                className={titleInput}
              />
              <Pencil
                size={12}
                aria-hidden="true"
                className="pointer-events-none absolute right-2 text-zinc-300 opacity-60 transition-opacity group-hover/title:opacity-100 group-focus-within/title:opacity-0 dark:text-zinc-600"
              />
            </div>
          )}
          {file.unreadable ? (
            <p
              className="truncate px-2 pt-0.5 text-[11px] leading-tight text-rose-600 dark:text-rose-400"
              title={file.changedOnDisk ? CHANGED_ON_DISK : undefined}
            >
              {file.changedOnDisk
                ? CHANGED_ON_DISK
                : `${file.noSound ? 'No sound in' : 'Could not read'} this file — remove it to convert`}
            </p>
          ) : own ? (
            <div className="flex min-w-0 items-center gap-2 pl-1 pr-2 text-xs">
              <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                className="inline-flex shrink-0 items-center gap-0.5 rounded py-1 pr-1 font-medium text-accent-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 dark:text-accent-400"
              >
                <ChevronRight size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
                {own.length} chapters
              </button>
              <span className="shrink-0 font-mono text-[11px] text-zinc-500 sm:hidden dark:text-zinc-400">{durationText}</span>
              {!open && (
                <span className="truncate text-zinc-500 dark:text-zinc-400">
                  {own.map((c, k) => c.title.trim() || `Chapter ${firstNumber + k}`).join(' · ')}
                </span>
              )}
            </div>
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
          disabled={busy}
          data-remove-file
          aria-label={`Remove ${name}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-500 dark:hover:text-rose-400"
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>

      {own && open && !file.unreadable && (
        <ol id={listId} aria-label={`Chapters in ${name}`} className="mt-1 flex flex-col gap-0.5 sm:pl-[5.5rem]">
          {own.map((c, k) => (
            <li key={c.id} className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-right font-mono text-xs text-zinc-500 dark:text-zinc-400">
                {formatClock(c.startMs)}
              </span>
              <input
                type="text"
                value={c.title}
                onChange={(e) => setChapterTitles({ [c.id]: e.target.value })}
                onKeyDown={handleTitleKeys}
                placeholder={`Chapter ${firstNumber + k}`}
                aria-label={`Chapter title, at ${formatClock(c.startMs)} in the file`}
                title="Click to rename this chapter"
                data-chapter-input
                className={`${titleInput} placeholder-zinc-400 dark:placeholder-zinc-500`}
              />
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}
