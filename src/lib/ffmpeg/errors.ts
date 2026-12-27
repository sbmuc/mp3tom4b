import { LIKELY_TOO_BIG_BYTES } from '@/lib/audio/bitrate'

// Running out of memory, in each browser engine's words: the wasm memory
// trap (measured in V8 and JavaScriptCore; SpiderMonkey's from its message
// list), a failed allocation, or ffmpeg's own ENOMEM line (see run.ts).
// Safari's "Out of bounds memory access" used to go unrecognised.
const OUT_OF_MEMORY_PATTERN = new RegExp(
  [
    'memory access out of bounds', // Chrome, Edge, Opera (V8)
    'out of bounds memory access', // Safari (JavaScriptCore)
    'RuntimeError: index out of bounds', // Firefox (SpiderMonkey)
    'out of memory', // all engines, and ffmpeg
    'allocation failed', // V8: "Array buffer allocation failed"
    'allocation size overflow', // SpiderMonkey
    'could not allocate memory', // V8: WebAssembly.Memory
    'Cannot allocate memory', // ffmpeg: ENOMEM
    'invalid (typed )?array( buffer)? length', // a buffer too big to make
    'failed to grow', // SpiderMonkey: wasm memory
    'Aborted\\(OOM\\)',
  ].join('|'),
  'i',
)

// A wasm trap or abort that isn't memory: the engine stopped mid-run.
const TRAP_PATTERN = /Aborted\(|RuntimeError: unreachable|Unreachable code should not be executed|unreachable executed/i
// The engine's call stack ran out (V8, JavaScriptCore / SpiderMonkey).
const STACK_PATTERN = /Maximum call stack size exceeded|too much recursion/i
// Most of the input couldn't be decoded (run.ts, ffmpeg's exit code 69).
const DAMAGED_PATTERN = /couldn't decode most of the input/i

// The browser couldn't read back a Blob (Chrome: "NotReadableError … could
// not be read"). Seen joining about 3.8 GB of encoded chapters, which the browser
// could no longer hold; reading a source file it means the file changed on disk
// after it was added. A file that is gone altogether is a NotFoundError ("A
// requested file or directory could not be found…"): seen splitting a book, 6
// minutes in. Safari says NotFoundError ("The object can not be found here.")
// for any change, even a file only saved again or touched: seen three times in
// three days for one Safari user in Dec 2026, a minute into the encode.
// Firefox has its own names (checked in 157): NS_ERROR_FAILURE for a file that
// got shorter, NS_ERROR_FILE_NOT_FOUND for one moved or deleted, and outside a
// worker "AbortError: The operation was aborted." A file that got longer, or
// has other contents, it reads without a word.
const NOT_READABLE_PATTERN = new RegExp(
  [
    'NotReadableError',
    'could not be read, typically due to permission problems',
    'NotFoundError',
    'requested file or directory could not be found',
    'NS_ERROR_(FAILURE|FILE_[A-Z_]+)',
    'The operation was aborted',
  ].join('|'),
  'i',
)
// Steps that read the encoded parts kept in the page, not the user's files.
const PART_STEP_PATTERN = /^(joining chapters|reading encoded output of)\b/i
// The cover image couldn't be decoded or saved as a JPEG (resize.ts). Chrome:
// "InvalidStateError: The source image could not be decoded."
const COVER_IMAGE_PATTERN = /source image could not be decoded|InvalidStateError|EncodingError|Canvas toBlob failed/i

/**
 * Where a tool was when it failed, for the anonymous failure counts. Kept next
 * to the error, not in its message, so what the user reads doesn't change.
 * The converter names its steps in the message instead ("encoding chapter
 * 3/10: …"; see failureDetails).
 */
export type FailureStep = 'cover' | 'reading' | 'splitting' | 'encoding' | 'copying' | 'reading_output' | 'joining'

const failureSteps = new WeakMap<object, FailureStep>()

/**
 * Remember the step a tool was in when `err` was thrown, and return the error
 * to throw on. ffmpeg.wasm's worker sends its errors back as plain text
 * ("NotReadableError: …"), which can't carry a step: that is wrapped in an
 * Error with the same message, so what the user reads and how it is counted
 * stay the same. A bare number (ffmpeg.wasm's POSIX codes) is counted by its
 * value, so it stays as it is, without a step.
 */
export function noteFailureStep(err: unknown, step: FailureStep): unknown {
  const carrier = typeof err === 'string' ? new Error(err) : err
  if (typeof carrier === 'object' && carrier !== null) failureSteps.set(carrier, step)
  return carrier
}

function notedStep(err: unknown): FailureStep | undefined {
  return typeof err === 'object' && err !== null ? failureSteps.get(err) : undefined
}

/** Whether the failing step read the encoded parts kept in the page, not the user's files. */
function inPartStep(err: unknown, raw: string): boolean {
  return PART_STEP_PATTERN.test(raw) || notedStep(err) === 'joining'
}

export const DAMAGED_OR_PROTECTED =
  "most of this file couldn't be decoded. It may be damaged, or protected with DRM (like books bought from Audible), which no converter can open. Try another copy of the file."

export const ENGINE_STACK =
  'The converter hit an internal limit on this file. Refresh the page and try again; if it keeps happening, please let me know which browser you use.'

export const TOO_BIG_FOR_BROWSER =
  "This audiobook is too big for your browser to put together. Pick a lower bitrate, or convert the book in two parts."

export const OUT_OF_MEMORY =
  'Your browser ran out of memory. Close other tabs and programs and try again; a lower bitrate or a shorter audiobook needs less memory.'

/**
 * The same for a tool that reworks one whole book (compress, add chapters,
 * merge, edit): what it takes grows with the book's length, and a lower
 * bitrate hardly changes it. A 25.9-hour book failed to compress at 48, 48 and
 * then 32 kbps, ten minutes each time, on the advice above.
 */
export const OUT_OF_MEMORY_WHOLE_BOOK =
  "Your browser ran out of memory. Close other tabs and programs, or restart the browser, then try again. What this takes grows with the audiobook's length; a lower bitrate hardly changes it."

/**
 * A source file changed on disk after it was added. The browser holds only a
 * reference to the file and refuses it once the file is changed, moved or
 * deleted, even when it is back later, so the file has to be added again; the
 * converter and the merger skip a file already in the list, so remove it first.
 */
export const SOURCE_CHANGED =
  "the file couldn't be read any more. It was changed, moved or deleted after you added it, for example while it was still downloading, syncing or being copied. Remove it, add it again, and leave the files alone until it's done."

/**
 * The same for Add chapters, which keeps the chapters and details when the
 * same file is added again. Its "Remove file" starts over, so that advice
 * would cost them: in Dec 2026 a visitor with 51 pasted chapter times clicked
 * Create six times instead.
 */
export const SOURCE_CHANGED_ADD_AGAIN =
  "the file couldn't be read any more. It was changed, moved or deleted after you added it, for example while it was still downloading, syncing or being copied. Add the same file again: the chapters and details you set stay. Then leave the file alone until it's done."

/**
 * A finished book bigger than a browser can hold (LIKELY_TOO_BIG_BYTES) that
 * failed when it was read out of the engine. A 72-hour merge of 2.3 GB in
 * Firefox said only "TypeError: …" (Dec 2026).
 */
export function tooBigToHold(bytes: number, advice: string): string {
  return `At about ${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB this audiobook is too big for your browser to hold in one piece. ${advice}`
}

/** The cover image failed to be made into the JPEG that goes into the book. */
export const COVER_UNUSABLE =
  "The cover image couldn't be used. Add it again or pick another image, then try again. Your audio files are fine."

export const ENGINE_DOWNLOAD_FAILED =
  "The converter couldn't be downloaded. Check your internet connection, or whether an ad or content blocker stops it, then try again. Your files are still here and haven't been sent anywhere."

/**
 * How the engine download failed, for the failure counts: the request never
 * got an answer (offline, blocked), the server answered with an error, the
 * download broke off partway, or the browser couldn't make room for it. Two
 * failures on an Android phone in Dec 2026 converted in Firefox minutes later,
 * on the same phone, and without this nothing told which it was.
 */
export type EngineLoadKind = 'network' | `http_${number}` | 'interrupted' | 'memory'

/**
 * The engine (ffmpeg-core) couldn't be fetched: offline, blocked by an
 * extension or a network filter, or an HTTP error. Thrown by client.ts; the
 * message is the browser's, which says nothing about the user's files.
 */
export class EngineLoadError extends Error {
  readonly kind: EngineLoadKind

  constructor(detail: string, kind: EngineLoadKind = 'network') {
    super(`couldn't download the converter: ${detail}`)
    this.name = 'EngineLoadError'
    this.kind = kind
  }
}

/** The kind for a download that broke off while being read: a failed allocation is memory. */
export function interruptedKind(err: unknown): EngineLoadKind {
  return err instanceof RangeError || OUT_OF_MEMORY_PATTERN.test(extractMessage(err)) ? 'memory' : 'interrupted'
}

export function isEngineLoadError(err: unknown): boolean {
  return err instanceof EngineLoadError || (err instanceof Error && err.name === 'EngineLoadError')
}

/**
 * What to say when a tool couldn't read a dropped file: the engine message
 * when it was the engine that failed (the file is fine), else `fallback`.
 */
export function readFailureMessage(err: unknown, fallback: string): string {
  return isEngineLoadError(err) ? ENGINE_DOWNLOAD_FAILED : fallback
}

/**
 * Map a raw error from ffmpeg.wasm into a user-readable label.
 * ffmpeg.wasm throws numbers (POSIX codes), bare strings, or Error objects
 * with cryptic wasm messages — none of which mean anything to end users.
 * `wholeBook`: the tool reworks one whole book, so running out of memory is
 * about its length (OUT_OF_MEMORY_WHOLE_BOOK). `sourceChanged`: what to say
 * when a source file changed on disk, if not SOURCE_CHANGED. `tooBig`: the
 * finished book's expected size and what to do instead; a failure reading out
 * a book above LIKELY_TOO_BIG_BYTES says so (tooBigToHold), whatever the
 * browser's words.
 */
export function humanizeFfmpegError(
  err: unknown,
  opts: { wholeBook?: boolean; sourceChanged?: string; tooBig?: { bytes: number; advice: string } } = {},
): string {
  if (isEngineLoadError(err)) return ENGINE_DOWNLOAD_FAILED
  const raw = extractMessage(err)
  const outOfMemory = opts.wholeBook ? OUT_OF_MEMORY_WHOLE_BOOK : OUT_OF_MEMORY

  if (opts.tooBig && opts.tooBig.bytes > LIKELY_TOO_BIG_BYTES && notedStep(err) === 'reading_output') {
    return tooBigToHold(opts.tooBig.bytes, opts.tooBig.advice)
  }

  // Memory exhaustion — by far the most common failure on large audiobooks.
  // Converting, what it takes is about twice the finished file, so the
  // bitrate and length matter; the number of files doesn't.
  if (OUT_OF_MEMORY_PATTERN.test(raw)) {
    return outOfMemory
  }

  // In place of the browser's own "The source image could not be decoded."
  if (notedStep(err) === 'cover' && COVER_IMAGE_PATTERN.test(`${errorName(err)}: ${raw}`)) return COVER_UNUSABLE

  if (NOT_READABLE_PATTERN.test(raw)) {
    if (inPartStep(err, raw)) return TOO_BIG_FOR_BROWSER
    return capitalize(`${chapterPrefix(raw)}${opts.sourceChanged ?? SOURCE_CHANGED}`)
  }

  if (DAMAGED_PATTERN.test(raw)) return capitalize(`${chapterPrefix(raw)}${DAMAGED_OR_PROTECTED}`)

  if (STACK_PATTERN.test(raw)) return ENGINE_STACK

  // Wasm aborted (instance terminated mid-execution — often a cancel).
  if (TRAP_PATTERN.test(raw)) {
    return 'Conversion was interrupted. Refresh the page and try again.'
  }

  // POSIX-style error codes thrown as plain numbers by ffmpeg.wasm.
  if (typeof err === 'number') {
    if (err === 28) return outOfMemory
    if (err === 1) return "Couldn't read one of the input files. It may be corrupt or in an unsupported codec."
    return `Conversion failed with code ${err}.`
  }

  // Tagged errors from convert.ts already carry "<step> chapter X/Y: <reason>" —
  // preserve them, just strip the wasm-y bits.
  if (raw && raw.length > 0 && raw !== '[object Object]') return raw

  return 'Conversion failed. Refresh the page and try again.'
}

/** What kind of failure an error is, for anonymous counts (no message, no names). */
export type FailureReason =
  | 'out_of_memory'
  | 'interrupted'
  | 'unreadable_input'
  | 'ffmpeg_exit'
  | 'file_system'
  | 'engine_stopped'
  | 'browser_storage'
  | 'source_moved'
  | 'damaged_input'
  | 'stack_overflow'
  | 'engine_download'
  | 'other'

export function failureReason(err: unknown): FailureReason {
  if (isEngineLoadError(err)) return 'engine_download'
  const raw = extractMessage(err)
  if (err === 28 || OUT_OF_MEMORY_PATTERN.test(raw)) return 'out_of_memory'
  if (NOT_READABLE_PATTERN.test(raw)) return inPartStep(err, raw) ? 'browser_storage' : 'source_moved'
  if (DAMAGED_PATTERN.test(raw)) return 'damaged_input'
  if (STACK_PATTERN.test(raw)) return 'stack_overflow'
  if (TRAP_PATTERN.test(raw)) return 'interrupted'
  if (err === 1 || /invalid data|could ?n[o']t read|corrupt|unsupported codec/i.test(raw)) return 'unreadable_input'
  // A step's ffmpeg run failed for a reason other than memory (run.ts).
  if (/ffmpeg exited with code/i.test(raw)) return 'ffmpeg_exit'
  // ffmpeg.wasm's own "not loaded" / "terminate()" errors: the engine was gone.
  if (/ffmpeg is not loaded|called FFmpeg\.terminate|failed to import ffmpeg-core/i.test(raw)) return 'engine_stopped'
  // Emscripten's file system ("FS error"): typically an output that was never written.
  if (/FS error|ErrnoError/i.test(raw)) return 'file_system'
  return 'other'
}

// Error class names sent as they are: a fixed list, so nothing the user typed
// or a file was called can get through. Not plain "Error": every tagged
// failure is wrapped in one, so it says nothing.
const ERROR_CLASSES = new Set([
  'RangeError', 'TypeError', 'RuntimeError', 'InternalError', 'SyntaxError', 'ReferenceError',
  'DOMException', 'NotReadableError', 'NotFoundError', 'NotAllowedError', 'SecurityError', 'AbortError',
  'QuotaExceededError', 'DataCloneError', 'InvalidStateError', 'EncodingError', 'FFmpegExitError',
  'EngineLoadError', 'NS_ERROR_FAILURE', 'NS_ERROR_FILE_NOT_FOUND', 'NS_ERROR_FILE_ACCESS_DENIED',
])

/** "encoding chapter 3/10: " or "joining chapters: ", the converter's step prefix. */
function chapterPrefix(raw: string): string {
  return /^[^:]*chapter \d+\/\d+: /i.exec(raw)?.[0] ?? ''
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The error's class ("RangeError", "RuntimeError", …) when it is one from the
 * list, read from the "<Class>: message" text the ffmpeg worker sends (or
 * Firefox's '[Exception... "Failure"  nsresult: "0x80004005 (NS_ERROR_FAILURE)"
 * …]'), or from the Error itself.
 */
function errorClass(err: unknown, raw: string): string | undefined {
  const rest = raw.replace(/^[^:]*chapter \d+\/\d+: |^joining chapters: /i, '')
  const named = (/^([A-Za-z]+): /.exec(rest) ?? /^\[Exception\.\.\. .*\((NS_ERROR_[A-Z_]+)\)/.exec(rest))?.[1]
  if (named && ERROR_CLASSES.has(named)) return named
  if (err instanceof Error && ERROR_CLASSES.has(err.name)) return err.name
  return undefined
}

/**
 * Name-free details of a failure, sent with its reason: ffmpeg's exit code,
 * the step (the converter's from its message, "encoding chapter 3/10: …" →
 * "encoding"; the other tools' from noteFailureStep) and the error's class
 * from a fixed list. Never the message itself, which can contain chapter or
 * file names.
 */
export function failureDetails(err: unknown): Record<string, string | number> {
  const raw = extractMessage(err)
  const details: Record<string, string | number> = {}
  const cls = errorClass(err, raw)
  if (cls) details.errorClass = cls
  const code = /exit(?:ed with)? code (-?\d+)/i.exec(raw)?.[1]
  if (code !== undefined) details.exitCode = Number(code)
  else if (typeof err === 'number') details.exitCode = err
  const step = /^(reading encoded output of|reading|encoding|joining chapters)\b/i.exec(raw)?.[1]
  if (step) details.step = step === 'reading encoded output of' ? 'reading_output' : step.replace(' ', '_')
  else {
    const noted = notedStep(err)
    if (noted) details.step = noted
  }
  if (err instanceof EngineLoadError) details.engineError = err.kind
  return details
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : ''
}

function extractMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (typeof err === 'number') return `error code ${err}`
  if (err == null) return ''
  return String(err)
}
