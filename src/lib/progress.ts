import type { ConversionStatus } from '@/types'

/**
 * Whether a tool is at work: everything after it starts and before it is done
 * or has failed. One rule for every tool. The compressor and Add chapters each
 * kept their own list of busy steps, and both left out 'muxing'. So during
 * "Finalizing audiobook…", the run's last and most memory-hungry step (minutes
 * on a long book), the progress bar went away, the screen could lock, closing
 * the tab gave no warning and the start button worked again.
 */
export function isWorking(status: ConversionStatus): boolean {
  return status !== 'idle' && status !== 'done' && status !== 'error'
}
