/**
 * The audio the tools take. The engine (ffmpeg-core) decodes much more than
 * the six formats the site started with, so everything it reads that people
 * actually have is accepted: AAC (ADTS), AIFF, WMA, MP4 (the audio of a
 * video, such as a recorded lecture), Ogg (.oga), WebM/Matroska audio and
 * MPEG layer II. M4B is not here: the converter points those to the M4B tools.
 */
export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp3', '.m4a', '.wav', '.flac', '.ogg', '.opus',
  '.aac', '.aif', '.aiff', '.aifc', '.wma', '.mp4', '.oga', '.webm', '.weba', '.mka', '.mp2',
])

/**
 * A file's type for the anonymous failure counts: its extension when it is one
 * the tools take (or .m4b), else "other". Only from this fixed list, so
 * nothing else of the file's name gets through. Pure.
 */
export function audioFormatOf(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  return AUDIO_EXTENSIONS.has(ext) || ext === '.m4b' ? ext.slice(1) : 'other'
}

/** The formats as the drop zones list them (the common ones; the FAQ has all). */
export const AUDIO_FORMATS_LABEL = 'MP3 · M4A · AAC · WAV · AIFF · FLAC · OGG · Opus · WMA · WebM'

/** The same in a sentence, for messages. */
export const AUDIO_FORMATS_TEXT = 'MP3, M4A, AAC, WAV, AIFF, FLAC, OGG, Opus, WMA, WebM, MKA, MP4 or MP2'

/** For a file input's accept attribute: every audio extension, plus audio/*. */
export const AUDIO_ACCEPT = ['audio/*', ...AUDIO_EXTENSIONS].join(',')

/**
 * Copy-protected audiobooks: Audible's .aa/.aax/.aaxc and iTunes' .m4p. No
 * converter can open them (the audio is encrypted), so they are named as
 * such instead of being called "not audio".
 */
export const DRM_EXTENSIONS: ReadonlySet<string> = new Set(['.aa', '.aax', '.aaxc', '.m4p'])

const ACCEPTED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/flac',
  'audio/x-flac',
  'audio/ogg',
  'audio/opus',
  'audio/aac',
  'audio/x-aac',
  'audio/aiff',
  'audio/x-aiff',
  'audio/x-ms-wma',
  'audio/webm',
  'audio/x-matroska',
])

/** Max total input size before we show a warning (1.5 GB) */
export const MAX_TOTAL_BYTES = 1.5 * 1024 * 1024 * 1024

/** ".mp3" for "Chapter 1.MP3"; "" without an extension. */
export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

export function isAudioFile(file: File): boolean {
  if (ACCEPTED_MIME_TYPES.has(file.type)) return true
  return AUDIO_EXTENSIONS.has(extensionOf(file.name))
}

export function isDrmFile(name: string): boolean {
  return DRM_EXTENSIONS.has(extensionOf(name))
}

/**
 * The ids of the files the browser can't read any more. A picked or dropped
 * File is only a reference to the file on disk: once that file is changed,
 * moved or deleted, every read fails (Chrome: NotReadableError or
 * NotFoundError; Safari: NotFoundError, even for a file only saved again), and
 * keeps failing when the file is back. One byte of each tells: the last one,
 * since Firefox reads a file that got shorter without an error, as far as it
 * goes. Chrome notices a moved or deleted file only once it has been read
 * before, which the drop zone always does. In Dec 2026 a visitor added a moved
 * book again without removing the old row, and the next run failed on it after
 * 12 minutes.
 */
export async function unreadableNow(files: readonly { id: string; file: File }[]): Promise<string[]> {
  const readable = await Promise.all(
    files.map(async ({ file }) => {
      try {
        const last = Math.max(0, file.size - 1)
        return (await file.slice(last, file.size).arrayBuffer()).byteLength === file.size - last
      } catch {
        return false
      }
    }),
  )
  return files.filter((_, i) => !readable[i]).map((f) => f.id)
}

export function validateFiles(files: File[]): { valid: File[]; rejected: File[] } {
  const valid: File[] = []
  const rejected: File[] = []
  for (const file of files) {
    if (isAudioFile(file)) valid.push(file)
    else rejected.push(file)
  }
  return { valid, rejected }
}
