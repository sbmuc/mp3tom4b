'use client'

import { getFFmpeg } from './client'
import { mountBlobs, unmount } from './files'
import { oneAtATime } from './serial'

const PROBE_DIR = '/mnt_probe_m4b'

/** probeM4bInfo's error for a file with no audio ffmpeg can read. */
export const NO_AUDIO_FOUND = 'no audio found in the file'

/**
 * What the tools that take one M4B say when it can't be read on drop. The
 * editor and the splitter used to take such a file (an empty one shows as a
 * book with one chapter) and fail only on saving: in Dec 2026 a visitor typed
 * and pasted 36 chapters for half an hour before "ffmpeg couldn't read the
 * input (exit code 1)".
 */
export const UNREADABLE_M4B = 'Could not read that file. It may be incomplete (still downloading or copying?), damaged, or not an M4B.'

export interface AudioStreamInfo {
  /** Codec name, lower-cased (e.g. "aac"), or null if not found. */
  codec: string | null
  /** Sample rate in Hz, or null if not reported. */
  sampleRate: number | null
  /** Channel layout as ffmpeg prints it ("mono", "stereo", "5.1", …), or null. */
  channelLayout: string | null
}

export interface M4bProbeInfo extends AudioStreamInfo {
  /** Duration in ms, or null if it couldn't be parsed. */
  durationMs: number | null
  /** Current overall bitrate in kbps, or null if not reported. */
  currentBitrateKbps: number | null
  /** Number of chapter markers found in the container. */
  chapterCount: number
  /** Whether the file carries an embedded cover (attached_pic video stream). */
  hasCover: boolean
}

const DURATION_RE = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d{1,2})/
const BITRATE_RE = /bitrate:\s*(\d+)\s*kb\/s/
const CHAPTER_RE = /Chapter #\d+:\d+/
const COVER_RE = /attached pic/i
const VIDEO_STREAM_RE = /Stream #\d+:\d+.*:\s*Video:/i
const AUDIO_LINE_RE = /Stream #\d+:\d+.*?:\s*Audio:\s*([A-Za-z0-9_.\-]+)/i
const SAMPLE_RATE_RE = /(\d+)\s*Hz/
const CHANNELS_RE = /\d+\s*Hz,\s*([^,]+)/

/**
 * Parse the first audio `Stream …` line into codec / sample rate / channels.
 * Pure + unit-testable — no ffmpeg dependency.
 */
export function parseAudioStream(logLines: string[]): AudioStreamInfo {
  for (const line of logLines) {
    const m = line.match(AUDIO_LINE_RE)
    if (!m) continue
    const rateM = line.match(SAMPLE_RATE_RE)
    const chM = line.match(CHANNELS_RE)
    return {
      codec: m[1].toLowerCase(),
      sampleRate: rateM ? Number(rateM[1]) : null,
      channelLayout: chM ? chM[1].trim() : null,
    }
  }
  return { codec: null, sampleRate: null, channelLayout: null }
}

/**
 * Parse ffmpeg's `-i` header dump (one message per line) into structured M4B
 * info. Pure + unit-testable — no ffmpeg dependency.
 */
export function parseM4bProbe(logLines: string[]): M4bProbeInfo {
  let durationMs: number | null = null
  let currentBitrateKbps: number | null = null
  let chapterCount = 0
  let hasCover = false

  for (const line of logLines) {
    if (durationMs == null) {
      const d = line.match(DURATION_RE)
      if (d) {
        const h = Number(d[1])
        const mi = Number(d[2])
        const s = Number(d[3])
        const cs = Number(d[4].padEnd(2, '0'))
        durationMs = ((h * 3600 + mi * 60 + s) * 100 + cs) * 10
      }
    }
    if (currentBitrateKbps == null) {
      const b = line.match(BITRATE_RE)
      if (b) currentBitrateKbps = Number(b[1])
    }
    if (CHAPTER_RE.test(line)) chapterCount++
    if (!hasCover && (COVER_RE.test(line) || VIDEO_STREAM_RE.test(line))) hasCover = true
  }

  return { durationMs, currentBitrateKbps, chapterCount, hasCover, ...parseAudioStream(logLines) }
}

/**
 * Probe an existing M4B/M4A for duration, current bitrate, chapter count, and
 * cover presence. Runs a single `ffmpeg -i` (no output) so it only reads the
 * container header — fast, no full decode. Runs entirely in-browser.
 */
// Files dropped together are probed at the same moment on the shared instance;
// each needs its own virtual file, or one overwrites the other.
let probeSeq = 0

export function probeM4bInfo(file: File): Promise<M4bProbeInfo> {
  return oneAtATime(() => probeM4bInfoNow(file))
}

async function probeM4bInfoNow(file: File): Promise<M4bProbeInfo> {
  const ffmpeg = await getFFmpeg()
  const lines: string[] = []
  const handler = ({ message }: { message: string }) => {
    lines.push(message)
  }
  ffmpeg.on('log', handler)

  // Mounted, not copied in: only the header is read (see files.ts).
  const virtualName = `probe_m4b_${++probeSeq}`
  try {
    await mountBlobs(ffmpeg, PROBE_DIR, [{ name: virtualName, data: file }])
    try {
      // No output file → ffmpeg exits with an error after printing the header.
      // We only care about the log it emits along the way.
      await ffmpeg.exec(['-hide_banner', '-i', `${PROBE_DIR}/${virtualName}`])
    } catch {
      // expected
    }
  } finally {
    ffmpeg.off('log', handler)
    await unmount(ffmpeg, PROBE_DIR)
  }

  const info = parseM4bProbe(lines)
  // No audio stream: ffmpeg couldn't read the file at all ("moov atom not
  // found" for one cut off mid-download, "Invalid data found" for one that
  // isn't an MP4). Said now, not after the user starts: a 541 MB file showed
  // as a book without chapters, and the compressor failed on it at once, four
  // times over.
  if (info.codec == null) throw new Error(NO_AUDIO_FOUND)
  return info
}
