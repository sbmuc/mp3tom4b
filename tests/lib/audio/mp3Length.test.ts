import { describe, expect, it } from 'vitest'
import { countedMp3Length, parseFrame } from '@/lib/audio/mp3Length'
import { concat, frame, frameLength, frames, id3v1, id3v2, secondsOf, vbriFrame, xingFrame } from './mp3Frames'

const LOW = { bitrateIndex: 1 } // 32 kbps
const HIGH = { bitrateIndex: 9 } // 128 kbps
const blob = (parts: Uint8Array[]) => new Blob([concat(parts)])

// A VBR file that opens with silence: 50 frames at 32 kbps, then 200 at 128.
// Estimated from its first frames, it would seem about 3.4 times as long.
const vbrBody = () => [...frames(50, LOW), ...frames(200, HIGH)]
const VBR_SEC = secondsOf(250)
const VBR_KBPS = Math.round(((50 * frameLength(LOW) + 200 * frameLength(HIGH)) * 8) / VBR_SEC / 1000)

describe('parseFrame', () => {
  it('reads an MPEG-1 Layer III header', () => {
    expect(parseFrame(frame(HIGH), 0)).toMatchObject({ version: 1, sampleRate: 44100, samples: 1152, length: 417, mono: false })
  })

  it('reads MPEG-2 and 2.5, mono', () => {
    expect(parseFrame(frame({ bitrateIndex: 4, version: 2, mono: true }), 0)).toMatchObject({ version: 2, sampleRate: 22050, samples: 576, mono: true })
    expect(parseFrame(frame({ bitrateIndex: 4, version: 2.5 }), 0)).toMatchObject({ version: 2.5, sampleRate: 11025 })
  })

  it('refuses what isn’t a countable Layer III header', () => {
    const b = frame(HIGH)
    expect(parseFrame(b, 1)).toBeNull()
    expect(parseFrame(Uint8Array.from([0xff, 0xfb, 0x00, 0x00]), 0)).toBeNull() // free format
    expect(parseFrame(Uint8Array.from([0xff, 0xfb, 0xf0, 0x00]), 0)).toBeNull() // bitrate index 15
    expect(parseFrame(Uint8Array.from([0xff, 0xfd, 0x90, 0x00]), 0)).toBeNull() // Layer II
    expect(parseFrame(Uint8Array.from([0xff, 0xf9, 0x80, 0x00]), 0)).toBeNull() // AAC's ADTS sync
    expect(parseFrame(Uint8Array.from([0xff, 0xfb]), 0)).toBeNull()
  })
})

describe('an MP3 without sound', () => {
  // The least ffmpeg takes for an MP3 is two frames in a row after the length
  // header (tests/integration/noSound.test.ts holds this against ffmpeg).
  const NONE = { durationMs: 0, bitrateKbps: 0 }
  const header = xingFrame('Info', { frames: 9040, bytes: 3_770_000 }) // promises 236 seconds
  const count = (parts: Uint8Array[]) => countedMp3Length(blob(parts))

  it('counts 0, whatever its header promises', async () => {
    expect(await count([header])).toEqual(NONE)
    expect(await count([header, frame(HIGH)])).toEqual(NONE)
    expect(await count([xingFrame('Xing', { frames: 0, bytes: 417 })])).toEqual(NONE)
    expect(await count([xingFrame('Info', {})])).toEqual(NONE)
    expect(await count([vbriFrame(9040, 3_770_000), frame(HIGH)])).toEqual(NONE)
  })

  it('also between tags, and without a header', async () => {
    expect(await count([id3v2(300_000), header, id3v1()])).toEqual(NONE)
    expect(await count([id3v2(500), header, frame(HIGH), id3v1()])).toEqual(NONE)
    expect(await count([frame(HIGH), id3v1()])).toEqual(NONE)
  })

  it('also when something else follows the header, however long', async () => {
    expect(await count([header, new Uint8Array(50_000)])).toEqual(NONE)
    expect(await count([header, new Uint8Array(5_000_000)])).toEqual(NONE)
    // A sync here and there, with no frame where the next should be.
    const strays = new Uint8Array(200_000)
    for (let i = 0; i < strays.length; i += 1000) strays.set([0xff, 0xfb, 0x90, 0x00], i)
    expect(await count([header, strays])).toEqual(NONE)
  })

  it('has sound from two frames in a row, even when the second is cut off', async () => {
    // Null: the header's length stands, so the converter can say part is missing.
    expect(await count([header, ...frames(2, HIGH)])).toBeNull()
    expect(await count([header, frame(HIGH), frame(HIGH).subarray(0, 4)])).toBeNull()
  })

  it('looks through the whole file before it says there is none', async () => {
    expect(await count([header, new Uint8Array(100_000), ...frames(50, HIGH)])).toBeNull()
    // Two frames across the edge of the 4 MB reads.
    for (const zeros of [4_194_304, 4_194_304 + 70_000, 4_194_304 + 72_000]) {
      expect(await count([header, new Uint8Array(zeros), ...frames(2, HIGH)]), `${zeros} zeros`).toBeNull()
    }
    // Sound in another format than the header's frame.
    expect(await count([header, ...frames(50, { bitrateIndex: 4, version: 2, mono: true })])).toBeNull()
  })

  it('reads little of a file that has sound', async () => {
    const right = xingFrame('Info', { frames: 12_000, bytes: 417 + 12_000 * frameLength(HIGH) })
    const big = blob([id3v2(1000), right, ...frames(12_000, HIGH)])
    let read = 0
    const slice = big.slice.bind(big)
    big.slice = (from = 0, to = big.size) => ((read += to - from), slice(from, to))
    expect(await countedMp3Length(big)).toBeNull()
    expect(read).toBeLessThan(80_000)
  })
})

describe('countedMp3Length', () => {
  it('counts a VBR file with no length header, whose first frames make it look far longer', async () => {
    const r = await countedMp3Length(blob(vbrBody()))
    expect(r).toEqual({ durationMs: Math.round(VBR_SEC * 1000), bitrateKbps: VBR_KBPS })
    expect(VBR_KBPS).toBeGreaterThan(100) // not the 32 of its first frames
  })

  it('counts past ID3 tags at the start and the end, and one in the middle', async () => {
    const parts = [id3v2(300_000), ...frames(50, LOW), id3v2(2000), ...frames(200, HIGH), id3v1()]
    expect((await countedMp3Length(blob(parts)))?.durationMs).toBe(Math.round(VBR_SEC * 1000))
  })

  it('finds the frames again after bytes that aren’t a frame', async () => {
    // Zeros, and a lone header the next bytes don't confirm.
    const junk = concat([new Uint8Array(700), Uint8Array.from([0xff, 0xfb, 0x90, 0x00]), new Uint8Array(300)])
    const parts = [...frames(50, LOW), junk, ...frames(200, HIGH)]
    expect((await countedMp3Length(blob(parts)))?.durationMs).toBe(Math.round(VBR_SEC * 1000))
  })

  it('counts MPEG-2 frames as 576 samples', async () => {
    const spec = { bitrateIndex: 4, version: 2 as const, mono: true }
    expect((await countedMp3Length(blob(frames(400, spec))))?.durationMs).toBe(Math.round(secondsOf(400, 2) * 1000))
  })

  it('counts a file bigger than one read', async () => {
    // About 5 MB, so frames cross the 4 MB reads.
    const r = await countedMp3Length(blob([...frames(100, LOW), ...frames(12_000, HIGH)]))
    expect(r?.durationMs).toBe(Math.round(secondsOf(12_100) * 1000))
  })

  it('leaves out a last frame the file cuts off', async () => {
    const cut = frame(HIGH).subarray(0, 200)
    expect((await countedMp3Length(blob([...vbrBody(), cut])))?.durationMs).toBe(Math.round(VBR_SEC * 1000))
  })

  it('returns null when a Xing, Info or VBRI header says the length', async () => {
    const bytes = 417 + 50 * frameLength(LOW) + 200 * frameLength(HIGH)
    expect(await countedMp3Length(blob([xingFrame('Xing', { frames: 250, bytes }), ...vbrBody()]))).toBeNull()
    expect(await countedMp3Length(blob([xingFrame('Info', { frames: 250 }), ...frames(250, HIGH)]))).toBeNull()
    expect(await countedMp3Length(blob([vbriFrame(250, bytes), ...vbrBody()]))).toBeNull()
    expect(await countedMp3Length(blob([id3v2(5000), xingFrame('Xing', { frames: 250, bytes }), ...vbrBody()]))).toBeNull()
  })

  it('counts a file joined after its header was written, without the header frame', async () => {
    // The header covers the first 250 frames; another 250 were added after.
    const bytes = 417 + 50 * frameLength(LOW) + 200 * frameLength(HIGH)
    const r = await countedMp3Length(blob([xingFrame('Xing', { frames: 250, bytes }), ...vbrBody(), ...vbrBody()]))
    expect(r?.durationMs).toBe(Math.round(2 * VBR_SEC * 1000))
  })

  it('keeps the header of a file that was cut off, so the converter can say part is missing', async () => {
    const bytes = 417 + 2 * (50 * frameLength(LOW) + 200 * frameLength(HIGH))
    expect(await countedMp3Length(blob([xingFrame('Xing', { frames: 500, bytes }), ...vbrBody()]))).toBeNull()
  })

  it('counts a file whose Xing header has no frame count', async () => {
    const r = await countedMp3Length(blob([xingFrame('Xing', {}), ...vbrBody()]))
    expect(r?.durationMs).toBe(Math.round((VBR_SEC + secondsOf(1)) * 1000))
  })

  it('returns null for what isn’t an MP3', async () => {
    expect(await countedMp3Length(new Blob([]))).toBeNull()
    expect(await countedMp3Length(new Blob(['this is not an mp3 file '.repeat(200)]))).toBeNull()
    expect(await countedMp3Length(new Blob([new Uint8Array(100_000)]))).toBeNull()
    // AAC in ADTS: the same 0xFFF sync, layer bits 00.
    expect(await countedMp3Length(new Blob([concat(Array.from({ length: 50 }, () => Uint8Array.from([0xff, 0xf1, 0x50, 0x80, 0x10, 0x1f, 0xfc, ...new Array(130).fill(0)])))]))).toBeNull()
  })
})
