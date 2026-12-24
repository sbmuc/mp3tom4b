import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

interface Props {
  /** The run is still going; otherwise its file is ready. */
  running: boolean
  /** How the changes get in after all, while it runs. */
  meanwhile?: ReactNode
  /** The same once the file is ready. */
  again: ReactNode
}

/** What's on the page is no longer what the file was made from (see useRunInputs). */
export default function ChangedNote({ running, meanwhile = 'To include them, cancel and start again.', again }: Props) {
  return (
    <div
      role="status"
      className="mt-4 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>
        {running ? "Your changes since this started won't be in the file." : "You've made changes that aren't in this file."}{' '}
        {running ? meanwhile : again}
      </p>
    </div>
  )
}
