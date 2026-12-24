'use client'

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { ArrowDownAZ, ArrowDownZA } from 'lucide-react'
import { useConversionStore } from '@/lib/store/conversionStore'
import { formatBytes } from '@/lib/audio/format'
import { bookChapters, keptChapters, type BookChapter } from '@/lib/audio/ownChapters'
import { SORT_INSTRUCTIONS, sortAnnouncements } from '@/lib/a11y/sortAnnouncements'
import { isWorking } from '@/lib/progress'
import type { AudioFile } from '@/types'
import ChapterModeChoice from './ChapterModeChoice'
import ChapterTools, { type ToolChapter } from './ChapterTools'
import FileListItem from './FileListItem'

/**
 * Where each chapter starts in the book, known once every file's length is.
 * In whole seconds: the M4B's own chapter marks come from the encoded audio
 * and land a little off the files' lengths anyway.
 */
function toolChapters(files: AudioFile[], chapters: BookChapter[]): ToolChapter[] {
  const known = files.every((f) => f.duration != null)
  const fileStarts: number[] = []
  let at = 0
  for (const f of files) {
    fileStarts.push(at)
    at += f.duration ?? 0
  }
  return chapters.map((c) => ({
    title: c.title,
    startMs: known ? Math.floor(fileStarts[c.file] + c.startMs / 1000) * 1000 : null,
  }))
}

const SORT_LABEL = {
  asc: 'Sorted A→Z',
  desc: 'Sorted Z→A',
  custom: 'Custom order',
} as const

export default function FileList() {
  const files = useConversionStore((s) => s.files)
  const reorderFiles = useConversionStore((s) => s.reorderFiles)
  const sortDirection = useConversionStore((s) => s.sortDirection)
  const setSortDirection = useConversionStore((s) => s.setSortDirection)
  const setChapterTitles = useConversionStore((s) => s.setChapterTitles)
  const chapterMode = useConversionStore((s) => s.chapterMode)
  // What is encoded stays as it is during a run; titles, tags and the cover can go on after it.
  const busy = useConversionStore((s) => isWorking(s.progress.status))

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  if (files.length === 0) return null

  const totalBytes = files.reduce((sum, f) => sum + f.file.size, 0)
  const showSortControls = files.length >= 2
  const chapters = bookChapters(files, chapterMode)
  const someKept = chapters.some((c) => c.own !== null)

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      reorderFiles(String(active.id), String(over.id))
    }
  }

  const directionButtonClass = (active: boolean) =>
    `inline-flex items-center justify-center rounded-md border p-1.5 text-zinc-600 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300 ${
      active
        ? 'border-accent-500 bg-accent-50 text-accent-700 dark:border-accent-400 dark:bg-accent-950/40 dark:text-accent-300'
        : 'border-zinc-300 bg-white hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800'
    }`

  return (
    <section aria-label="Audio file list" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          <span className="font-medium">{files.length}</span> file
          {files.length === 1 ? '' : 's'}
          <span className="text-zinc-500 dark:text-zinc-500"> · </span>
          <span className="font-mono text-xs">{formatBytes(totalBytes)}</span>
          {showSortControls && (
            <>
              <span className="text-zinc-500 dark:text-zinc-500"> · </span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {SORT_LABEL[sortDirection]}
              </span>
            </>
          )}
        </p>

        {showSortControls && (
          <div className="flex items-center gap-2">
            {sortDirection === 'custom' && (
              <button
                type="button"
                onClick={() => setSortDirection('asc')}
                disabled={busy}
                className="text-xs text-accent-700 underline hover:text-accent-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-accent-400 dark:hover:text-accent-300"
              >
                Reset to A→Z
              </button>
            )}
            <div className="inline-flex gap-1" role="group" aria-label="Sort order">
              <button
                type="button"
                onClick={() => setSortDirection('asc')}
                disabled={busy}
                aria-label="Sort A to Z"
                aria-pressed={sortDirection === 'asc'}
                className={directionButtonClass(sortDirection === 'asc')}
              >
                <ArrowDownAZ size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setSortDirection('desc')}
                disabled={busy}
                aria-label="Sort Z to A"
                aria-pressed={sortDirection === 'desc'}
                className={directionButtonClass(sortDirection === 'desc')}
              >
                <ArrowDownZA size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      <ChapterModeChoice disabled={busy} />

      {chapters.length >= 2 && (
        <ChapterTools<Record<string, string>>
          idPrefix="convert-chapters"
          chapters={toolChapters(files, chapters)}
          onTitles={(titles) => setChapterTitles(Object.fromEntries(chapters.map((c, i) => [c.id, titles[i] ?? c.title])))}
          snapshot={() => Object.fromEntries(chapters.map((c) => [c.id, c.title]))}
          restore={setChapterTitles}
          disabled={busy}
        />
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{
          announcements: sortAnnouncements(
            files.map((f) => f.id),
            (id) => {
              const f = files.find((x) => x.id === id)
              if (!f) return 'The chapter'
              return (!keptChapters(f, chapterMode) && f.chapterTitle.trim()) || f.file.name
            },
          ),
          screenReaderInstructions: SORT_INSTRUCTIONS,
        }}
      >
        <SortableContext items={files.map((f) => f.id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-2">
            {files.map((file, index) => (
              <FileListItem
                key={file.id}
                file={file}
                index={index}
                own={keptChapters(file, chapterMode) ? chapters.filter((c) => c.file === index) : null}
                firstNumber={chapters.findIndex((c) => c.file === index) + 1}
                busy={busy}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
        Click a title to rename it{someKept && ', or open the chapters in a file to see and rename those'}.
        {showSortControls && ' Drag to reorder, or tab to the drag handle and use ↑ ↓ arrow keys.'}
      </p>
    </section>
  )
}
