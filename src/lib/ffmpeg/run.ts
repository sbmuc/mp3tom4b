import type { FFmpeg } from '@ffmpeg/ffmpeg'

/** Why ffmpeg failed, as far as its log tells. */
export type ExitCause = 'out_of_memory' | 'unreadable_input' | 'damaged_input' | 'unknown'

const MESSAGES: Record<ExitCause, (code: number) => string> = {
  out_of_memory: (code) => `ffmpeg ran out of memory (exit code ${code})`,
  unreadable_input: (code) => `ffmpeg couldn't read the input (exit code ${code})`,
  damaged_input: (code) => `ffmpeg couldn't decode most of the input (exit code ${code})`,
  unknown: (code) => `ffmpeg exited with code ${code}`,
}

/** ffmpeg exited with an error code. */
export class FFmpegExitError extends Error {
  constructor(
    readonly code: number,
    readonly kind: ExitCause,
  ) {
    super(MESSAGES[kind](code))
    this.name = 'FFmpegExitError'
  }
}

// What ffmpeg logs when an allocation fails: with memory growth enabled the
// wasm heap doesn't abort, malloc returns NULL and ffmpeg says so in its own
// words, e.g. "Out of memory" when the 2 GB heap is full, or "Error
// allocating the encoding context." (both seen in tests/integration/
// outOfMemory.test.ts).
const OUT_OF_MEMORY_LOG = /Cannot allocate memory|Out of memory|ENOMEM|Error allocating|Failed to allocate|Could not allocate/i
// ffmpeg's exit code when most frames failed to decode (more than its
// -max_error_rate, 2/3 by default): a badly damaged file, or one protected
// with DRM. Seen in the field after 17 minutes on an M4B.
const TOO_MANY_DECODE_ERRORS = 69
// What it logs for input it can't make sense of: a damaged or cut-off file.
const UNREADABLE_LOG = /Invalid data found when processing input|moov atom not found|could not find codec parameters/i

/**
 * Run a step that must succeed, and throw when ffmpeg fails, instead of
 * carrying on and tripping over its missing or cut-off output a step later
 * (an unexplained "FS error"). The log is only scanned here, for the line
 * that says why; it never leaves this function, because it can contain the
 * input's tags.
 */
export async function runFFmpeg(ffmpeg: FFmpeg, args: string[]): Promise<void> {
  let kind: ExitCause = 'unknown'
  const onLog = ({ message }: { message: string }) => {
    if (OUT_OF_MEMORY_LOG.test(message)) kind = 'out_of_memory'
    else if (kind === 'unknown' && UNREADABLE_LOG.test(message)) kind = 'unreadable_input'
  }
  ffmpeg.on('log', onLog)
  try {
    const code = await ffmpeg.exec(args)
    if (code === TOO_MANY_DECODE_ERRORS) throw new FFmpegExitError(code, 'damaged_input')
    if (code !== 0) throw new FFmpegExitError(code, kind)
  } finally {
    ffmpeg.off('log', onLog)
  }
}

/** ffmpeg gives times in microseconds; this many is 31 years. */
const NOT_A_TIME = 1e15

/**
 * Tell `report` how far ffmpeg is in the run that follows, as a share (0–1),
 * until the function this returns is called. ffmpeg's own share is of the whole
 * input: give `lengthSec` for a run that makes only that much audio of it.
 *
 * Its first report can come before anything is written, with the largest number
 * there is for a time. Taken as "all done", it sent the bar to 99% and back, and
 * left a book without chapters without a time left.
 */
export function watchProgress(ffmpeg: FFmpeg, report: (share: number) => void, lengthSec?: number): () => void {
  const onProgress = ({ progress, time }: { progress: number; time: number }) => {
    if (time > NOT_A_TIME) return
    report(Math.max(0, Math.min(1, lengthSec ? time / 1_000_000 / lengthSec : progress)))
  }
  ffmpeg.on('progress', onProgress)
  return () => ffmpeg.off('progress', onProgress)
}
