/**
 * What the AAC inside an MP4 (M4A, M4B) really is, from its own configuration
 * (the AudioSpecificConfig in the `esds` box). The MP4 header, which the tag
 * reader goes by, is wrong about two things:
 *
 * - The channel count: ffmpeg and Apple write 2 for mono as well. A mono book
 *   came out as a stereo M4B, which at 64 kbps and below costs treble (see
 *   keptTrebleKHz).
 * - The sample rate of HE-AAC, which is stored at half the rate that is heard.
 *   Apple's files give the half, and a book made at that loses its treble.
 *
 * HE-AAC v2 calls itself mono too: it stores one channel plus a recipe to make
 * two of it. Its stored rate is at most 24 kHz, and some files don't say that
 * they are HE-AAC. So a file counts as mono only when its rate is higher, or
 * when it says that it isn't HE-AAC (ffmpeg's encoder does).
 */

import { child, path, readBoxes, soundTrack, type Box } from './mp4Boxes'

const AAC_LC = 2
const HE_AAC = 5
const HE_AAC_V2 = 29
const SYNC_EXTENSION = 0x2b7
const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
/** HE-AAC is stored at half the rate that is heard: never above this. */
const HIGHEST_HE_STORED_RATE = 24000

export interface AacConfig {
  /** Certainly one channel. */
  mono: boolean
  /** In Hz: the rate that is heard, where the configuration tells. */
  sampleRate: number
}

/** Reads bits from the front; past the end they come out as NaN. */
function bitReader(bytes: Uint8Array): (count: number) => number {
  let at = 0
  return (count) => {
    let value = 0
    for (let i = 0; i < count; i++, at++) {
      const byte = bytes[at >> 3]
      if (byte === undefined) return NaN
      value = value * 2 + ((byte >> (7 - (at & 7))) & 1)
    }
    return value
  }
}

/** The AudioSpecificConfig in an `esds` box: tag 5, inside tags 3 and 4. */
function audioSpecificConfig(view: DataView, esds: Box): Uint8Array | null {
  let at = esds.start + 4 // version and flags
  while (at < esds.end) {
    const tag = view.getUint8(at++)
    let length = 0
    for (let more = true; more && at < esds.end; at++) {
      const byte = view.getUint8(at)
      length = length * 128 + (byte & 0x7f)
      more = byte >= 0x80
    }
    if (tag === 5) return at + length <= esds.end ? new Uint8Array(view.buffer, view.byteOffset + at, length) : null
    if (tag === 3) {
      if (at + 3 > esds.end || view.getUint8(at + 2) & 0xe0) return null // optional fields nobody writes
      at += 3
    } else if (tag === 4) at += 13
    else return null
  }
  return null
}

/** The first sound track's configuration, or null without one. `bytes` hold the `moov` box. Pure. */
export function readAacConfig(bytes: Uint8Array): AacConfig | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const moov = readBoxes(view, 0, bytes.byteLength).find((b) => b.type === 'moov')
  const trak = moov && soundTrack(view, moov)
  const stsd = trak && path(view, trak, ['mdia', 'minf', 'stbl', 'stsd'])
  if (!stsd) return null
  // version, flags and entry count (8), then the entries
  const mp4a = readBoxes(view, stsd.start + 8, stsd.end).find((b) => b.type === 'mp4a')
  if (!mp4a) return null
  // 28 bytes of fixed fields, then boxes
  const esds = child(view, { ...mp4a, start: mp4a.start + 28 }, 'esds')
  const config = esds && audioSpecificConfig(view, esds)
  if (!config) return null

  const read = bitReader(config)
  const readRate = () => {
    const index = read(4)
    return index === 15 ? read(24) : SAMPLE_RATES[index]
  }
  const type = read(5)
  const storedRate = readRate()
  const channels = read(4)
  if (!(storedRate > 0) || Number.isNaN(channels)) return null
  const heAac = () => ({ mono: false, sampleRate: readRate() || storedRate })
  if (type === HE_AAC || type === HE_AAC_V2) return heAac()
  if (type !== AAC_LC) return { mono: false, sampleRate: storedRate }

  // Three flags (the second brings a 14-bit delay), then whether it is HE-AAC
  // after all: 1 yes, 0 no, NaN when the configuration ends before that.
  read(1)
  if (read(1) === 1) read(14)
  read(1)
  const extended = read(11) === SYNC_EXTENSION && read(5) === HE_AAC ? read(1) : NaN
  if (extended === 1) return heAac()
  return { mono: channels === 1 && (extended === 0 || storedRate > HIGHEST_HE_STORED_RATE), sampleRate: storedRate }
}
