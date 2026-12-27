/**
 * The real length of an MP3 whose own header doesn't say it.
 *
 * An MP3 normally opens with a Xing/Info or VBRI frame that holds its frame
 * count, and browsers and music-metadata take the length from it. Without one
 * they estimate it from the bitrate of the first frames. For a VBR file that
 * opens with silence that can be several times too long (Dec 2026: a
 * 10-minute file showed as 27 minutes, and the finished card then called it
 * damaged), and its bitrate far too low. Such files are counted frame by
 * frame. So is one without sound: its header can promise any length. Every
 * other file returns null, so the caller keeps what its header or container
 * says.
 */

export interface Mp3Length {
  /** 0 when there is no sound in the file (see NO_SOUND). */
  durationMs: number
  /** The audio's average bitrate: its frames' bytes over its length. */
  bitrateKbps: number
}

/**
 * An MP3 with nothing, or a single frame, after its length header: the empty
 * end piece a splitter leaves, or a download that broke off right away. ffmpeg
 * wants two frames in a row and refuses the whole file without them. The
 * length was taken from the header, so such a file was let in, and as the
 * shortest it came last: in Dec 2026 a book of 231 files most likely stopped
 * on one three times, after 13 to 24 minutes.
 */
const NO_SOUND: Mp3Length = { durationMs: 0, bitrateKbps: 0 }

interface Frame {
  version: 1 | 2 | 2.5
  sampleRate: number
  /** Samples per channel in the frame. */
  samples: number
  /** The frame's length in bytes, header included. */
  length: number
  mono: boolean
  crc: boolean
}

// Layer III bitrates in kbps by index; 0 (free format) and 15 aren't countable.
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const SAMPLE_RATES = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000] } as const

/** How far past the tags the first frame may start. */
const FIRST_FRAME_SEARCH = 64 * 1024
/** Bytes read at a time while counting. */
const CHUNK = 4 * 1024 * 1024
/** The longest Layer III frame: 320 kbps at 32 kHz, padded. */
const MAX_FRAME = 1441
/** A header whose byte count falls short of the audio by more than this share is stale. */
const STALE_SHARE = 0.05

/** The MPEG-1/2/2.5 Layer III frame header at `at`, or null if there isn't one. */
export function parseFrame(b: Uint8Array, at: number): Frame | null {
  if (at < 0 || at + 4 > b.length) return null
  const b1 = b[at + 1]
  const b2 = b[at + 2]
  if (b[at] !== 0xff || (b1 & 0xe0) !== 0xe0) return null
  const v = (b1 >> 3) & 3 // 0 = 2.5, 1 = reserved, 2 = 2, 3 = 1
  if (v === 1 || ((b1 >> 1) & 3) !== 1) return null // Layer III only
  const bitrateIndex = b2 >> 4
  const rateIndex = (b2 >> 2) & 3
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null
  const version = v === 3 ? 1 : v === 2 ? 2 : 2.5
  const kbps = (version === 1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex]
  const sampleRate = SAMPLE_RATES[version][rateIndex]
  const samples = version === 1 ? 1152 : 576
  const padding = (b2 >> 1) & 1
  return {
    version,
    sampleRate,
    samples,
    length: Math.floor(((samples / 8) * kbps * 1000) / sampleRate) + padding,
    mono: b[at + 3] >> 6 === 3,
    crc: (b1 & 1) === 0,
  }
}

const sameStream = (a: Frame, b: Frame) => a.version === b.version && a.sampleRate === b.sampleRate

const ascii = (b: Uint8Array, at: number, n: number) =>
  at + n <= b.length ? String.fromCharCode(...b.subarray(at, at + n)) : ''

const u32 = (b: Uint8Array, at: number) =>
  at + 4 <= b.length ? ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0 : 0

/** Where the frame at `at` holds a Xing/Info or VBRI header, or null. Such a frame has no sound in it. */
function lengthTag(b: Uint8Array, at: number, f: Frame): { kind: 'xing' | 'vbri'; at: number } | null {
  const side = f.version === 1 ? (f.mono ? 17 : 32) : f.mono ? 9 : 17
  for (const p of f.crc ? [at + 6 + side, at + 4 + side] : [at + 4 + side]) {
    const tag = ascii(b, p, 4)
    if (tag === 'Xing' || tag === 'Info') return { kind: 'xing', at: p }
  }
  return ascii(b, at + 36, 4) === 'VBRI' ? { kind: 'vbri', at: at + 36 } : null
}

/**
 * The frame count, and the byte count when there is one, from a Xing/Info or
 * VBRI header in the frame at `at`. Null when the frame has none, or one
 * without a frame count.
 */
export function lengthHeader(b: Uint8Array, at: number, f: Frame): { frames: number; bytes: number | null } | null {
  const tag = lengthTag(b, at, f)
  if (!tag) return null
  if (tag.kind === 'vbri') {
    const frames = u32(b, tag.at + 14)
    return frames > 0 ? { frames, bytes: u32(b, tag.at + 10) || null } : null
  }
  const flags = u32(b, tag.at + 4)
  if (!(flags & 1)) return null
  const frames = u32(b, tag.at + 8)
  return frames > 0 ? { frames, bytes: flags & 2 ? u32(b, tag.at + 12) : null } : null
}

/** The size of an ID3v2 tag at `at` (header, body and footer), or 0. */
function id3v2Size(b: Uint8Array, at: number): number {
  if (ascii(b, at, 3) !== 'ID3' || at + 10 > b.length) return 0
  const body = ((b[at + 6] & 0x7f) << 21) | ((b[at + 7] & 0x7f) << 14) | ((b[at + 8] & 0x7f) << 7) | (b[at + 9] & 0x7f)
  return 10 + body + (b[at + 5] & 0x10 ? 10 : 0)
}

/** A frame at `at` that the next frame confirms (or that ends the data), so a stray 0xFF byte isn't taken for one. */
function confirmedFrame(b: Uint8Array, at: number, end: number): Frame | null {
  const f = parseFrame(b, at)
  if (!f) return null
  const next = at + f.length
  if (next >= end) return next === end ? f : null
  const g = parseFrame(b, next)
  return g && sameStream(f, g) ? f : null
}

/** Whether two frames follow each other somewhere in `b`, from `from` on. */
function twoFramesIn(b: Uint8Array, from: number): boolean {
  for (let i = b.indexOf(0xff, from); i >= 0; i = b.indexOf(0xff, i + 1)) {
    const f = parseFrame(b, i)
    const next = f && parseFrame(b, i + f.length)
    if (next && sameStream(f, next)) return true
  }
  return false
}

const readBytes = async (blob: Blob, from: number, to: number) =>
  new Uint8Array(await blob.slice(from, Math.min(to, blob.size)).arrayBuffer())

/** The same for the rest of the file: only read when its first part has no two frames in a row. */
async function twoFramesAfter(blob: Blob, from: number, end: number): Promise<boolean> {
  for (let pos = from; pos < end; pos += CHUNK) {
    // A little of the next part too, for two frames across the edge.
    if (twoFramesIn(await readBytes(blob, pos, Math.min(end, pos + CHUNK + MAX_FRAME + 4)), 0)) return true
  }
  return false
}

/**
 * The exact length and average bitrate of an MP3 that has no usable length
 * header (or one that counts less than the file holds), by counting its frames.
 * A length of 0 for an MP3 without sound, whatever its header says. Null for
 * an MP3 whose header says its length, and for anything that isn't an MP3 or
 * can't be read.
 */
export async function countedMp3Length(blob: Blob): Promise<Mp3Length | null> {
  try {
    // Where the audio ends: before an ID3v1 tag.
    const tail = await readBytes(blob, Math.max(0, blob.size - 128), blob.size)
    const end = blob.size - (tail.length === 128 && ascii(tail, 0, 3) === 'TAG' ? 128 : 0)

    // Past the ID3v2 tags, which can hold a large cover.
    let start = 0
    for (;;) {
      const size = id3v2Size(await readBytes(blob, start, start + 10), 0)
      if (!size) break
      start += size
    }

    const head = await readBytes(blob, start, start + FIRST_FRAME_SEARCH + 8192)
    let firstAt = -1
    let first: Frame | null = null
    let tagged = false
    for (let i = 0; i < Math.min(head.length, FIRST_FRAME_SEARCH); i++) {
      const f = parseFrame(head, i)
      if (!f) continue
      // A length header can't be there by chance, so it needs no next frame.
      tagged = lengthTag(head, i, f) !== null
      if (tagged || confirmedFrame(head, i, end - start)) {
        firstAt = i
        first = f
        break
      }
    }
    if (!first) return null

    // Nearly always settled by what was read already: the frames start here.
    const soundFrom = firstAt + (tagged ? first.length : 0)
    if (!twoFramesIn(head, soundFrom)) {
      const rest = start + Math.max(soundFrom, head.length - MAX_FRAME - 4)
      if (!(await twoFramesAfter(blob, rest, end))) return NO_SOUND
    }

    const header = lengthHeader(head, firstAt, first)
    const audioBytes = end - start - firstAt
    // A header is stale when the file holds more than it says: files joined
    // after it was written. A file with less than it says was cut off, and
    // keeps the header's length, so the converter says part is missing.
    if (header) {
      const stale = header.bytes != null && audioBytes > header.bytes * (1 + STALE_SHARE)
      if (!stale) return null
    }

    // A stale header's frame holds no audio.
    const counted = await countFrames(blob, start + firstAt + (header ? first.length : 0), end, first)
    if (!counted || counted.seconds < 0.1) return null
    return {
      durationMs: Math.round(counted.seconds * 1000),
      bitrateKbps: Math.round((counted.bytes * 8) / counted.seconds / 1000),
    }
  } catch {
    return null
  }
}

/** Walk the frames from `from` to `end`, past anything between them that isn't one. */
async function countFrames(blob: Blob, from: number, end: number, like: Frame): Promise<{ seconds: number; bytes: number } | null> {
  let seconds = 0
  let bytes = 0
  let pos = from
  // After a good frame the next header is taken as it is; after anything
  // else, a frame counts only when the one after it confirms it.
  let inSync = true
  while (pos + 4 <= end) {
    const buf = await readBytes(blob, pos, Math.min(end, pos + CHUNK))
    const last = pos + buf.length >= end
    // Before a later buffer, stop where a frame and the header after it still fit.
    const safe = last ? buf.length : buf.length - 2 * MAX_FRAME - 4
    let i = 0
    while (i < safe && pos + i + 4 <= end) {
      const id3 = buf[i] === 0x49 ? id3v2Size(buf, i) : 0
      if (id3) {
        i += id3
        inSync = false
        continue
      }
      const f = inSync ? parseFrame(buf, i) : confirmedFrame(buf, i, buf.length)
      if (f && sameStream(f, like)) {
        // A frame cut off by the end of the file isn't counted.
        if (pos + i + f.length > end) return seconds > 0 ? { seconds, bytes } : null
        seconds += f.samples / f.sampleRate
        bytes += f.length
        i += f.length
        inSync = true
      } else {
        i++
        inSync = false
      }
    }
    pos += i
  }
  return seconds > 0 ? { seconds, bytes } : null
}
