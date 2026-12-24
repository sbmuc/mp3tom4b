'use client'

import type { DragEvent, ReactNode } from 'react'
import { useDropzone } from 'react-dropzone'
import { Upload } from 'lucide-react'

interface Props {
  onDrop: (files: File[]) => void
  multiple?: boolean
  /**
   * The tool is at work: nothing can be added until it is done. A file dropped
   * halfway took the place of the one on the page while the run went on, which
   * then offered the first book under the name of the second.
   */
  busy: boolean
  /** Still reading the last file, for a moment: a second one would get mixed up with it. */
  reading?: boolean
  /** The zone's name for screen readers. */
  label: string
  inputLabel: string
  /** What the file dialog shows. A drop takes anything: the tool says what it can't use. */
  accept: string
  prompt: ReactNode
  /** Said while files are held over the zone. */
  dropPrompt: string
  formats: string
  id?: string
  onDropCapture?: (e: DragEvent) => void
}

/**
 * Switched off, the zone no longer handles a drop itself, and the browser
 * would open the dropped file in place of the page, run and all.
 */
const refuse = (e: DragEvent) => {
  e.preventDefault()
  e.dataTransfer.dropEffect = 'none'
}

/** Where every tool takes its files: drop them, or click to browse. */
export default function ToolDropZone({
  onDrop,
  multiple = false,
  busy,
  reading = false,
  label,
  inputLabel,
  accept,
  prompt,
  dropPrompt,
  formats,
  id,
  onDropCapture,
}: Props) {
  const off = busy || reading
  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple, disabled: off })

  return (
    <div
      {...getRootProps()}
      {...(off ? { onDragOver: refuse, onDrop: refuse } : { onDropCapture })}
      id={id}
      role="button"
      aria-label={label}
      aria-disabled={off || undefined}
      className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
        busy ? 'cursor-not-allowed opacity-60' : reading ? 'cursor-progress' : 'cursor-pointer'
      } ${
        isDragActive
          ? 'border-accent-500 bg-accent-50 dark:border-accent-400 dark:bg-accent-950/40'
          : `border-zinc-300 dark:border-zinc-700 ${off ? '' : 'hover:border-zinc-400 dark:hover:border-zinc-600'}`
      }`}
    >
      <input {...getInputProps()} disabled={off} aria-label={inputLabel} accept={accept} />
      <Upload size={32} className="text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
      <p className="mt-3 text-base font-medium text-zinc-800 dark:text-zinc-100">
        {busy ? 'Busy. Files can be added again when this is done.' : isDragActive ? dropPrompt : prompt}
      </p>
      <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">{formats}</p>
    </div>
  )
}
