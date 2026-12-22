import { pickEncodeTarget, type EncodeTarget } from '@/lib/ffmpeg/concatPlan'
import type { AudioFile, Bitrate, Genre } from '@/types'

export const BITRATE_OPTIONS: readonly Bitrate[] = [32, 48, 64, 96, 128, 192, 256]
export const DEFAULT_BITRATE: Bitrate = 64

/** The smallest option that keeps a lossy source of `kbps` (the top one if none does). */
function atLeast(kbps: number): Bitrate {
  return BITRATE_OPTIONS.find((o) => o >= kbps) ?? BITRATE_OPTIONS[BITRATE_OPTIONS.length - 1]
}

/**
 * Pick a sensible default bitrate from the source files and selected genre.
 *
 * Rules (kept deliberately conservative — audiobooks default to 64):
 * - Every source lossy at a known 48 kbps or less: the smallest setting that
 *   keeps them (32 or 48). At 64 a 32 kbps book came out twice its size and
 *   no better, since re-encoding can't add what the files don't have.
 * - Otherwise, if any source is lossless OR above 256 kbps, AND the genre is
 *   not "Audiobook", suggest 96 kbps: higher-fidelity content paired with
 *   non-spoken-word genres benefits from a small bump.
 * - Otherwise the standard 64 kbps default.
 */
export function suggestBitrate(opts: {
  files: Pick<AudioFile, 'sourceBitrateKbps' | 'sourceLossless'>[]
  genre: Genre
}): Bitrate {
  const { files, genre } = opts
  if (files.length === 0) return DEFAULT_BITRATE
  const lowSource = lowSourceKbps(files)
  if (lowSource != null) return atLeast(lowSource)
  const anyHighFidelity = files.some(
    (f) => f.sourceLossless === true || (f.sourceBitrateKbps ?? 0) > 256
  )
  if (anyHighFidelity && genre !== 'Audiobook') return 96
  return DEFAULT_BITRATE
}

/**
 * The highest source bitrate when every file is lossy at a known bitrate
 * below the default (so a lower setting keeps everything), else null.
 */
export function lowSourceKbps(files: Pick<AudioFile, 'sourceBitrateKbps' | 'sourceLossless'>[]): number | null {
  if (files.length === 0) return null
  if (!files.every((f) => f.sourceLossless !== true && (f.sourceBitrateKbps ?? 0) > 0)) return null
  const highest = Math.max(...files.map((f) => f.sourceBitrateKbps ?? 0))
  return atLeast(highest) < DEFAULT_BITRATE ? highest : null
}

/**
 * The bitrate an M4B keeps when its AAC files are joined as they are (the
 * converter's copy path, `mayStreamCopy`): their average, by length, in kbps.
 * Null when a file's bitrate or length isn't known. Issue #32: a visitor who
 * picked 64 kbps got 69, and 55 for another book, without being told why.
 */
export function keptKbps(files: Pick<AudioFile, 'sourceBitrateKbps' | 'duration'>[]): number | null {
  if (files.length === 0) return null
  let bits = 0
  let seconds = 0
  for (const f of files) {
    if (!(f.sourceBitrateKbps != null && f.sourceBitrateKbps > 0 && f.duration != null && f.duration > 0)) return null
    bits += f.sourceBitrateKbps * f.duration
    seconds += f.duration
  }
  return Math.round(bits / seconds)
}

/**
 * Approximate output file size in bytes for the given total duration and
 * AAC bitrate. Container overhead (cover art, chapter atoms, mp4 boxes) is
 * small relative to a multi-hour audio stream, so we don't model it.
 */
export function estimateOutputBytes(totalSeconds: number, bitrateKbps: number): number {
  if (totalSeconds <= 0) return 0
  return (bitrateKbps * 1000 * totalSeconds) / 8
}

/**
 * Above this the M4B may not come together in a browser: 2.0 GB has worked
 * (Chrome and Safari), about 3.8 GB failed in Chrome after an hour of encoding,
 * joining the encoded chapters it could no longer hold. Warned about, not
 * blocked: the real limit depends on the browser and the machine.
 */
export const LIKELY_TOO_BIG_BYTES = 2 * 1024 * 1024 * 1024

/**
 * Above this length an M4B may not come together in a browser at all, at any
 * bitrate: ffmpeg keeps an entry for every AAC frame (about 155,000 an hour at
 * 44.1 kHz) in its memory, which can't grow past 2 GB. Measured with the
 * shipped core (Dec 2026): Chrome compressed a 91-hour book, but the core
 * couldn't write a 104-hour M4B ("Out of memory") and compressing a 104-hour
 * book stopped at once. Warned about, not blocked: the limit lies somewhere
 * in between, and a book at a lower sample rate has fewer frames.
 */
export const LIKELY_TOO_LONG_SEC = 90 * 3600

/** Format an estimated byte count for display, e.g. "~340 MB" or "~12 MB". */
export function formatEstimatedSize(bytes: number): string {
  if (bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `~${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `~${Math.round(bytes / (1024 * 1024))} MB`
  return `~${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

// The most ffmpeg's AAC encoder puts out per sample rate, in kbps, mono and
// stereo, asked for 320 kbps on pink noise (the hardest case; speech lands
// lower). Its bandwidth depends on the sample rate, so asking for more makes
// no difference: at 22 kHz, 256 kbps comes out at about 110.
const AAC_CEILING_KBPS: Record<number, [mono: number, stereo: number]> = {
  8000: [36, 41],
  11025: [50, 57],
  12000: [54, 62],
  16000: [73, 82],
  22050: [100, 112],
  24000: [109, 122],
  32000: [147, 163],
  44100: [202, 223],
  48000: [220, 243],
}

/** The highest bitrate the encoder reaches at this sample rate and channel count. */
export function aacCeilingKbps(target: EncodeTarget): number {
  const ceiling = AAC_CEILING_KBPS[target.sampleRate] ?? AAC_CEILING_KBPS[48000]
  return ceiling[target.channels === 1 ? 0 : 1]
}

/** The bitrate the M4B really gets: the setting, unless the encoder stops below it. */
export function effectiveKbps(bitrate: Bitrate, target: EncodeTarget): number {
  return Math.min(bitrate, aacCeilingKbps(target))
}

// The highest tone ffmpeg's AAC encoder keeps, by the kbps each channel gets:
// measured with the shipped core on pink noise at 44.1 and 48 kHz (Dec 2026).
// Everything above it is left out.
const TREBLE_KHZ: ReadonlyArray<[kbpsPerChannel: number, kHz: number]> = [
  [16, 4],
  [24, 7.75],
  [32, 12.25],
  [48, 16],
  [64, 17.25],
  [96, 19.5],
  [128, 22],
]

/** The highest tone (kHz) an M4B keeps at this bitrate, sample rate and channel count. */
export function keptTrebleKHz(bitrate: Bitrate, target: EncodeTarget): number {
  let highest = 0
  for (const [kbpsPerChannel, kHz] of TREBLE_KHZ) if (kbpsPerChannel <= bitrate / target.channels) highest = kHz
  return Math.min(highest, target.sampleRate / 2000)
}

/**
 * What a mono M4B keeps that a stereo one of the same size doesn't: the highest
 * tone of each, in whole kHz. Null when they keep about as much, and above 64
 * kbps, where stereo already keeps all there is in speech.
 */
export function monoTreble(bitrate: Bitrate, sampleRate: number): { mono: number; stereo: number } | null {
  if (bitrate > 64) return null
  const mono = Math.round(keptTrebleKHz(bitrate, { sampleRate, channels: 1 }))
  const stereo = Math.round(keptTrebleKHz(bitrate, { sampleRate, channels: 2 }))
  return mono > stereo ? { mono, stereo } : null
}

export interface BitrateAdvice {
  /** What stops a higher setting from helping. */
  reason: 'source' | 'sample_rate'
  /** The lowest setting that already keeps everything. */
  enough: Bitrate
  /** reason 'source': the highest bitrate among the files. */
  sourceKbps?: number
  /** reason 'sample_rate': the rate the M4B is made at, and what it tops out at. */
  sampleRate?: number
  ceilingKbps?: number
}

/**
 * When the chosen bitrate is higher than the audio can use, say why: the
 * files are lossy at a lower bitrate (re-encoding can't put back what they
 * don't have), or their sample rate caps the encoder. null when the choice
 * is fine, or when it can't be told (a lossless file, or one without a known
 * bitrate). AAC at the source's bitrate is at least as good as the MP3 was,
 * so the smallest setting at or above it is enough.
 */
export function bitrateAdvice(
  bitrate: Bitrate,
  files: Pick<AudioFile, 'sourceBitrateKbps' | 'sourceLossless' | 'sourceSampleRate' | 'sourceChannels'>[],
  mono = false,
): BitrateAdvice | null {
  if (files.length === 0) return null
  const target = pickEncodeTarget(files, mono)
  const ceilingKbps = aacCeilingKbps(target)
  const enoughForRate = atLeast(ceilingKbps)

  const lossy = files.every((f) => f.sourceLossless !== true && (f.sourceBitrateKbps ?? 0) > 0)
  if (lossy) {
    const sourceKbps = Math.max(...files.map((f) => f.sourceBitrateKbps ?? 0))
    const enoughForSource = atLeast(sourceKbps)
    if (enoughForSource <= enoughForRate && bitrate > enoughForSource) {
      return { reason: 'source', enough: enoughForSource, sourceKbps }
    }
  }
  if (bitrate > enoughForRate) {
    return { reason: 'sample_rate', enough: enoughForRate, sampleRate: target.sampleRate, ceilingKbps }
  }
  return null
}

/** The compressor's settings: it only ever makes a book smaller. */
export const COMPRESS_OPTIONS: readonly Bitrate[] = [32, 48, 64, 96, 128]

/** Saving less than a tenth isn't worth re-encoding a whole book for. */
const WORTH_COMPRESSING = 0.9

/** Whether compressing a book that is at `currentKbps` to `target` makes it noticeably smaller. */
export function compressShrinks(target: Bitrate, currentKbps: number | null): boolean {
  return currentKbps == null || target <= currentKbps * WORTH_COMPRESSING
}

/**
 * The compressor's first pick: 64, unless the book is already at about 64 or
 * below, then the highest setting that still shrinks it; 64 again when none
 * does (the page then says the book is as small as it gets here).
 */
export function defaultCompressBitrate(currentKbps: number | null): Bitrate {
  if (compressShrinks(DEFAULT_BITRATE, currentKbps)) return DEFAULT_BITRATE
  const lower = [...COMPRESS_OPTIONS].reverse().find((o) => o < DEFAULT_BITRATE && compressShrinks(o, currentKbps))
  return lower ?? DEFAULT_BITRATE
}

/** Whether any compressor setting makes a book at `currentKbps` noticeably smaller. */
export function canCompress(currentKbps: number | null): boolean {
  return COMPRESS_OPTIONS.some((o) => compressShrinks(o, currentKbps))
}
