import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { audioStreamSignature } from './concatPlan'
import { runFFmpeg } from './run'

/**
 * Mixing left and right into one channel, for the "Mono" option.
 *
 * At a set bitrate one channel gets all the bits, and ffmpeg's AAC encoder cuts
 * the treble by what each channel gets (keptTrebleKHz in bitrate.ts).
 *
 * The mix takes half of each channel (`rematrix_maxval=1.0`), so it is as loud
 * as the source. ffmpeg's plain `-ac 1` adds them up 3 dB louder, and clips.
 * A file that is mono already goes through as it is.
 *
 * One kind of recording would come out silent: where the right channel holds
 * the left one upside down (one lead of a tape deck connected the wrong way
 * round), the two cancel out. On headphones it only sounds odd, so the owner
 * may not know. The level is therefore measured before and after the mix, in
 * the same run (about a fifth slower), over all of the file: judged by a part
 * of it, a wrong guess would take the voice out of the rest. When next to
 * nothing is left, the file is encoded again with the right channel turned over.
 */

const LEVEL = 'astats=measure_perchannel=none:measure_overall=RMS_level'
export const MONO_MIX = `${LEVEL},aresample=ochl=mono:rematrix_maxval=1.0,${LEVEL}`
export const MONO_MIX_RIGHT_TURNED_OVER = 'pan=mono|c0=0.5*c0-0.5*c1'

/**
 * This much quieter after the mix, less than a tenth of the sound is left:
 * the other nine tenths were in the difference between the channels. Real
 * stereo loses 1 to 3 dB, a voice on one side only 3 dB.
 */
const CANCELS_OUT_DB = 10

const LEVEL_RE = /Parsed_astats_(\d+) @ .*RMS level dB:\s*(-?inf|-?[\d.]+)/

/**
 * Whether left and right cancelled each other out in a run with MONO_MIX, from
 * its log: a stereo source, and nearly nothing left after the mix. ffmpeg
 * prints a pair of levels per stretch of audio (it starts over when the format
 * changes halfway); all of them must say so, silent ones aside. Pure.
 */
export function channelsCancelOut(log: string[]): boolean {
  if (!/, (stereo|2 channels)$/.test(audioStreamSignature(log) ?? '')) return false
  const levels = log
    .map((line) => line.match(LEVEL_RE))
    .filter((m): m is RegExpMatchArray => m != null)
    .map((m) => ({ filter: Number(m[1]), dB: m[2].endsWith('inf') ? -Infinity : Number(m[2]) }))
  // The filters are numbered in the order the sound goes through them.
  const first = Math.min(...levels.map((l) => l.filter))
  const before = levels.filter((l) => l.filter === first).map((l) => l.dB)
  const after = levels.filter((l) => l.filter !== first).map((l) => l.dB)
  if (before.length !== after.length) return false
  const heard = before.map((dB, i) => ({ before: dB, after: after[i] })).filter((l) => l.before !== -Infinity)
  return heard.length > 0 && heard.every((l) => l.before - l.after >= CANCELS_OUT_DB)
}

/**
 * Run an encode whose arguments take the mix as a filter: with it when `mono`,
 * without it otherwise. `onAgain` is called when it has to be done a second
 * time. Throws when ffmpeg fails (see runFFmpeg).
 */
export async function runEncode(
  ffmpeg: FFmpeg,
  args: (mix?: string) => string[],
  mono: boolean,
  onAgain?: () => void,
): Promise<void> {
  if (!mono) return runFFmpeg(ffmpeg, args())
  const log: string[] = []
  const onLog = ({ message }: { message: string }) => {
    log.push(message)
  }
  ffmpeg.on('log', onLog)
  try {
    // The level is read from the log, and the log level persists across runs.
    await runFFmpeg(ffmpeg, ['-v', 'info', ...args(MONO_MIX)])
  } finally {
    ffmpeg.off('log', onLog)
  }
  if (!channelsCancelOut(log)) return
  onAgain?.()
  await runFFmpeg(ffmpeg, args(MONO_MIX_RIGHT_TURNED_OVER))
}
