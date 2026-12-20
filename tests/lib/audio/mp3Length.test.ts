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
