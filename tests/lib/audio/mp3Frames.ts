/**
 * Hand-built MPEG Layer III frames for the MP3 length tests: a real header,
 * then zeros (which can't be taken for a frame sync).
 */

export interface FrameSpec {
  /** Layer III bitrate index (9 = 128 kbps and 1 = 32 kbps in MPEG-1). */
  bitrateIndex: number
  version?: 1 | 2 | 2.5
  mono?: boolean
}

const RATE: Record<1 | 2 | 2.5, number> = { 1: 44100, 2: 22050, 2.5: 11025 }
const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

export const samplesPerFrame = (version: 1 | 2 | 2.5 = 1) => (version === 1 ? 1152 : 576)
export const sampleRate = (version: 1 | 2 | 2.5 = 1) => RATE[version]

export function frameLength({ bitrateIndex, version = 1 }: FrameSpec): number {
  const kbps = (version === 1 ? KBPS_V1 : KBPS_V2)[bitrateIndex]
  return Math.floor(((samplesPerFrame(version) / 8) * kbps * 1000) / RATE[version])
}

export function frame(spec: FrameSpec): Uint8Array {
  const { bitrateIndex, version = 1, mono = false } = spec
  const b = new Uint8Array(frameLength(spec))
  b[0] = 0xff
  // Sync, version (11 = 1, 10 = 2, 00 = 2.5), layer III, no CRC.
  b[1] = version === 1 ? 0xfb : version === 2 ? 0xf3 : 0xe3
  b[2] = bitrateIndex << 4 // sample rate index 0, no padding
  b[3] = mono ? 0xc0 : 0x00
  return b
}

export const frames = (n: number, spec: FrameSpec) => Array.from({ length: n }, () => frame(spec))

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((n, p) => n + p.length, 0)))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const putU32 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v >>> 24
  b[at + 1] = (v >>> 16) & 0xff
  b[at + 2] = (v >>> 8) & 0xff
  b[at + 3] = v & 0xff
}

/** A 128 kbps MPEG-1 stereo frame holding a Xing or Info header. */
export function xingFrame(tag: 'Xing' | 'Info', o: { frames?: number; bytes?: number }): Uint8Array {
  const b = frame({ bitrateIndex: 9 })
  const p = 4 + 32
  for (let i = 0; i < 4; i++) b[p + i] = tag.charCodeAt(i)
  putU32(b, p + 4, (o.frames != null ? 1 : 0) | (o.bytes != null ? 2 : 0))
  let at = p + 8
  if (o.frames != null) {
    putU32(b, at, o.frames)
    at += 4
  }
  if (o.bytes != null) putU32(b, at, o.bytes)
  return b
}

/** A 128 kbps MPEG-1 frame holding a VBRI header. */
export function vbriFrame(framesCount: number, bytes: number): Uint8Array {
  const b = frame({ bitrateIndex: 9 })
  for (let i = 0; i < 4; i++) b[36 + i] = 'VBRI'.charCodeAt(i)
  putU32(b, 46, bytes)
  putU32(b, 50, framesCount)
  return b
}

/** An ID3v2.3 tag with a body of `bodySize` bytes, 0xFF-heavy like cover art. */
export function id3v2(bodySize: number): Uint8Array {
  const b = new Uint8Array(10 + bodySize)
  b.set([0x49, 0x44, 0x33, 3, 0, 0, (bodySize >> 21) & 0x7f, (bodySize >> 14) & 0x7f, (bodySize >> 7) & 0x7f, bodySize & 0x7f])
  for (let i = 10; i < b.length; i++) b[i] = i % 3 === 0 ? 0xff : 0xfb
  return b
}

/** An ID3v1 tag, 128 bytes at the end of the file. */
export function id3v1(): Uint8Array {
  const b = new Uint8Array(128)
  b.set([0x54, 0x41, 0x47])
  return b
}

/** Seconds of audio in `n` frames of this version. */
export const secondsOf = (n: number, version: 1 | 2 | 2.5 = 1) => (n * samplesPerFrame(version)) / sampleRate(version)
