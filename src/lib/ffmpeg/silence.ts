'use client'

import type { ConversionProgress } from '@/types'
import { ffmpegLoadingLabel, getFFmpeg } from './client'
import { humanizeFfmpegError, SOURCE_CHANGED_ADD_AGAIN } from './errors'
import { mountBlobs, unmount } from './files'
import { FFmpegExitError } from './run'
import { oneAtATime } from './serial'

/**
 * "Detect from silence" in Add chapters: one pass over the file finds its
 * pauses, and the chapters are picked from those. The pass takes a while for a
 * long book and visitors made it four to seven times in a row, trying other
 * settings, so it looks for short pauses once and every setting picks from the
 * same list.
 */

const SILENCE_DIR = '/mnt_silence'
/** How quiet a pause is. */
const NOISE_DB = -30

export interface Silence {
  startMs: number
  endMs: number
}

/** The pauses in a file, and the shortest that was looked for. */
export interface PauseScan {
  pauses: Silence[]
  minGapMs: number
}

/** Shorter than any pause between chapters, so other settings need no new scan. */
export const SCAN_GAP_MS = 500

const SILENCE_START_RE = /silence_start:\s*(-?[\d.]+)/
const SILENCE_END_RE = /silence_end:\s*([\d.]+)/

/**
 * Parse ffmpeg's `silencedetect` log output into silence spans (ms). Pure +
 * unit-testable. `silence_start` and `silence_end` are emitted on separate
 * lines; a trailing unmatched start (silence running to EOF) is ignored.
 */
export function parseSilences(logLines: string[]): Silence[] {
  const silences: Silence[] = []
  let pendingStart: number | null = null
  for (const line of logLines) {
    const s = line.match(SILENCE_START_RE)
    if (s) {
      pendingStart = Math.max(0, Math.round(Number(s[1]) * 1000))
      continue
    }
    const e = line.match(SILENCE_END_RE)
    if (e && pendingStart != null) {
      silences.push({ startMs: pendingStart, endMs: Math.round(Number(e[1]) * 1000) })
      pendingStart = null
    }
  }
  return silences
}

/** What to look for: every pause that is long enough, or a number of chapters. */
export type SilenceSettings = { minGapMs: number; minChapterMs: number } | { count: number }

export interface SilenceChapters {
  /** Chapter start times (ms, whole seconds), always starting at 0. */
  starts: number[]
  /** Pauses inside the file that are long enough, used or not. */
  pauses: number
  /** The shortest pause a chapter starts at, null when none is used. */
  shortestMs: number | null
}

/** With a number of chapters, none is shorter than this, or than a quarter of the average. */
const COUNT_MIN_CHAPTER_MS = 2 * 60_000

/**
 * Pick chapter starts from the pauses, the longest pauses first, each far
 * enough from those picked before it and from both ends of the file. Pure.
 *
 * Longest first, because the pause between two chapters is nearly always
 * longer than those around it. Going through the file from the start and taking
 * each pause that was far enough from the one before, a pause in the middle of
 * a chapter could rule out the real start a minute later: that found 29 of 36
 * and 22 of 37 chapter starts in two narrated books of 21 and 29 hours, and
 * longest first finds all of them (Dec 2026).
 *
 * A start is the whole second nearest the middle of its pause, as the chapter
 * list shows whole seconds: inside the pause when that lasts a second or more.
 */
export function chaptersAtPauses(pauses: Silence[], durationMs: number, settings: SilenceSettings): SilenceChapters {
  const byCount = 'count' in settings
  const minGapMs = byCount ? SCAN_GAP_MS : settings.minGapMs
  const apartMs = byCount ? Math.min(COUNT_MIN_CHAPTER_MS, durationMs / settings.count / 4) : settings.minChapterMs
  const endMs = durationMs > 0 ? durationMs : Infinity
  const usable = pauses
    .map((p) => ({ at: (p.startMs + p.endMs) / 2, lengthMs: p.endMs - p.startMs }))
    .filter((p) => p.lengthMs >= minGapMs && p.at > 0 && p.at < endMs)

  const picked = [0]
  let shortestMs: number | null = null
  for (const p of [...usable].sort((a, b) => b.lengthMs - a.lengthMs)) {
    if (byCount && picked.length >= settings.count) break
    // A second at least: two chapters can't start in the same one.
    const apart = Math.max(1000, apartMs)
    if (endMs - p.at < apart || picked.some((at) => Math.abs(at - p.at) < apart)) continue
    picked.push(p.at)
    shortestMs = p.lengthMs
  }
  return {
    starts: picked.sort((a, b) => a - b).map((at) => Math.round(at / 1000) * 1000),
    pauses: usable.length,
    shortestMs,
  }
}

/**
 * Where the settings start for a file of this length. In the two narrated
 * books (see chaptersAtPauses) every pause between chapters was 3 s or longer,
 * with 13 and 26 others that long in between; at 1.5 s and 1 minute there were
 * hundreds. A short file can have short chapters, so it starts lower. Pure.
 */
export function silenceDefaults(durationMs: number): { minGapSec: number; minChapterMin: number } {
  return durationMs >= 60 * 60_000 ? { minGapSec: 3, minChapterMin: 5 } : { minGapSec: 1.5, minChapterMin: 1 }
}

const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`
const durationLabel = (ms: number) => (ms % 60_000 === 0 ? `${ms / 60_000} min` : seconds(ms))
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * One line telling the user what the detection did, so one that yields no
 * chapters never looks like nothing happened. Pure + unit-testable.
 */
export function describeSilenceResult(r: SilenceChapters, settings: SilenceSettings): string {
  const used = r.starts.length - 1
  if ('count' in settings) {
    if (r.pauses === 0) {
      return `No pauses of ${seconds(SCAN_GAP_MS)} or longer found, so there is nothing to go by. Split evenly, or paste a list with the times.`
    }
    if (used === 0) return `Found ${plural(r.pauses, 'pause')}, but none far enough from the start and the end of the file.`
    if (r.starts.length < settings.count) {
      return `Only ${plural(used, 'pause')} ${used === 1 ? 'is' : 'are'} long enough and far enough apart, so this makes ${plural(r.starts.length, 'chapter')}, not ${settings.count}.`
    }
    const pauses = used === 1 ? 'the longest pause' : `the ${used} longest pauses`
    const lengths = used === 1 ? seconds(r.shortestMs ?? 0) : `${seconds(r.shortestMs ?? 0)} or longer`
    return `Made ${r.starts.length} chapters at ${pauses} (${lengths}). A long pause inside a chapter can be among them, so listen where each one starts.`
  }
  const gap = `${settings.minGapMs / 1000} s`
  const shortest = durationLabel(settings.minChapterMs)
  if (r.pauses === 0) return `No pauses of ${gap} or longer found. Try a shorter pause.`
  const found = `Found ${plural(r.pauses, 'pause')} of ${gap} or longer`
  if (used === 0) {
    return `${found}, but none at least ${shortest} from the start and the end of the file. Lower the shortest chapter and detect again.`
  }
  const left = r.pauses - used
  const made = `${found} and made ${r.starts.length} chapters.`
  return left > 0
    ? `${made} ${plural(left, 'pause')} ${left === 1 ? 'was' : 'were'} left out: less than ${shortest} from a longer one, or from the start or end of the file.`
    : made
}

const TIME_RE = /time=(\d+):(\d{2}):(\d{2})\.(\d{1,2})/

/** How far ffmpeg is, from one of its progress lines, or null. */
export function elapsedMsFromLog(message: string): number | null {
  const m = message.match(TIME_RE)
  if (!m) return null
  return ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 100 + Number(m[4].padEnd(2, '0'))) * 10
}

/**
 * Find the pauses of `minGapMs` or longer in a file with ffmpeg's
 * silencedetect. A full decode pass, so it can be slow on long files: the
 * caller shows progress and holds a wake lock. Runs entirely in-browser.
 */
export async function scanForPauses(
  file: File,
  opts: { minGapMs: number; durationMs: number },
  onProgress?: (p: ConversionProgress) => void,
): Promise<PauseScan> {
  const emit = (p: ConversionProgress) => onProgress?.(p)
  emit({ status: 'probing', percent: 2, label: ffmpegLoadingLabel() })
  try {
    // It reads the log, so it takes its turn with the other probes (serial.ts).
    const pauses = await oneAtATime(() => scan(file, opts, emit))
    emit({ status: 'done', percent: 100, label: 'Done.' })
    return { pauses, minGapMs: opts.minGapMs }
  } catch (err) {
    // Without this a failed scan (a mount error) left the bar where it was.
    console.error('mp3tom4b silence scan failed:', err)
    emit({ status: 'error', percent: 0, label: humanizeFfmpegError(err, { sourceChanged: SOURCE_CHANGED_ADD_AGAIN }) })
    throw err
  }
}

async function scan(
  file: File,
  { minGapMs, durationMs }: { minGapMs: number; durationMs: number },
  emit: (p: ConversionProgress) => void,
): Promise<Silence[]> {
  const ffmpeg = await getFFmpeg()
  const input = `silence_in.${file.name.split('.').pop()?.toLowerCase() ?? 'bin'}`
  const lines: string[] = []
  const onLog = ({ message }: { message: string }) => {
    lines.push(message)
    const elapsed = durationMs > 0 ? elapsedMsFromLog(message) : null
    if (elapsed == null) return
    const fraction = Math.max(0, Math.min(1, elapsed / durationMs))
    emit({ status: 'probing', percent: 5 + Math.round(fraction * 94), label: 'Scanning for silence…', fraction })
  }

  emit({ status: 'probing', percent: 4, label: 'Scanning for silence…' })
  await mountBlobs(ffmpeg, SILENCE_DIR, [{ name: input, data: file }])
  try {
    ffmpeg.on('log', onLog)
    let code: number
    try {
      code = await ffmpeg.exec([
        '-hide_banner', '-v', 'info', '-i', `${SILENCE_DIR}/${input}`, '-vn',
        '-af', `silencedetect=noise=${NOISE_DB}dB:d=${minGapMs / 1000}`,
        '-f', 'null', '-',
      ])
    } finally {
      ffmpeg.off('log', onLog)
    }
    const pauses = parseSilences(lines)
    // A partly damaged file ends in an error too, with the pauses of the rest.
    if (code !== 0 && pauses.length === 0) throw new FFmpegExitError(code, 'unknown')
    return pauses
  } finally {
    await unmount(ffmpeg, SILENCE_DIR)
  }
}
