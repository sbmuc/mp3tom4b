'use client'

import { countedMp3Length } from '@/lib/audio/mp3Length'
import { getFFmpeg } from './client'
import { mountBlobs, unmount } from './files'
import { oneAtATime } from './serial'

const DURATION_RE = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d{1,2})/
// The file is mounted, not copied into memory (see convert.ts).
const PROBE_DIR = '/mnt_probe'

/**
 * What Add chapters says when it can't tell how long a dropped file is. It
 * used to take such a file (empty, broken, or not audio) and fail only at
 * Create: in Dec 2026 a visitor pasted 36 chapter times into an empty file
 * first.
 */
export const UNREADABLE_AUDIO =
  'Could not read that file. It may be incomplete (still downloading or copying?), damaged, or not an audio file.'

/**
 * Decode just enough of the file to read its duration via the browser's
 * native HTMLAudioElement. Reliable for any format the browser can play
 * (mp3, m4a, wav, ogg, opus and on most browsers flac).
 *
 * Exported so the drop zone can cheaply tell "unreadable" from "no duration in
 * the tags" without pulling in the ffmpeg core.
 */
export function probeDurationViaAudioElement(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    let settled = false

    const finish = (result: number | null) => {
      if (settled) return
      settled = true
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      resolve(result)
    }

    audio.preload = 'metadata'
    audio.addEventListener('loadedmetadata', () => {
      const d = audio.duration
      finish(isFinite(d) && d > 0 ? Math.round(d * 1000) : null)
    })
    audio.addEventListener('error', () => finish(null))
    // Timeout — some browsers stall on rare encodings.
    setTimeout(() => finish(null), 8000)
    audio.src = url
  })
}

/**
 * Probe an audio file to extract its duration in milliseconds.
 * Tries the browser-native path first, falls back to ffmpeg log parsing
 * only when the browser cannot decode the format.
 */
export async function probeDurationMs(file: File, virtualName: string): Promise<number> {
  // The browser only estimates an MP3 without a length header (see mp3Length.ts).
  if (/\.mp3$/i.test(file.name)) {
    const counted = await countedMp3Length(file)
    if (counted) return counted.durationMs
  }
  const native = await probeDurationViaAudioElement(file)
  if (native != null) return native
  return oneAtATime(() => probeDurationWithFFmpeg(file, virtualName))
}

async function probeDurationWithFFmpeg(file: File, virtualName: string): Promise<number> {
  const ffmpeg = await getFFmpeg()

  const lines: string[] = []
  const handler = ({ message }: { message: string }) => {
    lines.push(message)
  }
  ffmpeg.on('log', handler)

  try {
    await mountBlobs(ffmpeg, PROBE_DIR, [{ name: virtualName, data: file }])
    try {
      await ffmpeg.exec(['-hide_banner', '-i', `${PROBE_DIR}/${virtualName}`, '-f', 'null', '-'])
    } catch {
      // expected — we only care about the log
    }
  } finally {
    ffmpeg.off('log', handler)
    await unmount(ffmpeg, PROBE_DIR)
  }

  for (const line of lines) {
    const m = line.match(DURATION_RE)
    if (m) {
      const h = Number(m[1])
      const min = Number(m[2])
      const s = Number(m[3])
      const cs = Number(m[4].padEnd(2, '0'))
      return ((h * 3600 + min * 60 + s) * 100 + cs) * 10
    }
  }

  throw new Error(`Could not determine duration of ${file.name}`)
}
