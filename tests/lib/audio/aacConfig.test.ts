import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAacConfig } from '@/lib/audio/aacConfig'

const fixture = (name: string) => new Uint8Array(readFileSync(path.join(__dirname, '../../fixtures', name)))

describe('readAacConfig: real files', () => {
  it('knows a mono file from a stereo one, wherever the header sits', () => {
    expect(readAacConfig(fixture('aac-22k-mono-faststart.m4a'))).toEqual({ mono: true, sampleRate: 22050 })
    expect(readAacConfig(fixture('aac-44k-stereo.m4a'))).toEqual({ mono: false, sampleRate: 44100 })
    expect(readAacConfig(fixture('aac-48k-with-cover.m4a'))?.sampleRate).toBe(48000)
  })
})

// --- the configurations real encoders write, in a minimal header ------------

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16))
const zeros = (n: number) => new Uint8Array(n)
function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const size = 8 + payload.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(size)
  new DataView(out.buffer).setUint32(0, size)
  out.set(new TextEncoder().encode(type), 4)
  let at = 8
  for (const p of payload) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** One descriptor; `long`: its length in four bytes, as ffmpeg and Apple write it. */
const descriptor = (tag: number, long: boolean, ...payload: Uint8Array[]) => {
  const body = payload.flatMap((p) => [...p])
  return Uint8Array.from([tag, ...(long ? [0x80, 0x80, 0x80] : []), body.length, ...body])
}
const esds = (config: string, long: boolean) =>
  box('esds', zeros(4), descriptor(3, long, zeros(3), descriptor(4, long, zeros(13), descriptor(5, long, bytes(config)))))
const moov = (config: string, { long = true, handler = 'soun' } = {}) =>
  box(
    'moov',
    box('trak', box('mdia', box('hdlr', zeros(8), new TextEncoder().encode(handler), zeros(12)), box('minf', box('stbl',
      box('stsd', zeros(4), bytes('00000001'), box('mp4a', zeros(28), esds(config, long))),
    )))),
  )

describe('readAacConfig: what encoders write', () => {
  it.each([
    ['ffmpeg, 44.1 kHz', '120856e500', 44100],
    ['ffmpeg, 48 kHz', '118856e500', 48000],
    ['ffmpeg, 22 kHz, which says that it isn’t HE-AAC', '138856e500', 22050],
    ['Apple, 44.1 kHz', '1208', 44100],
  ])('mono: %s', (_, config, sampleRate) => {
    expect(readAacConfig(moov(config))).toEqual({ mono: true, sampleRate })
    expect(readAacConfig(moov(config, { long: false }))).toEqual({ mono: true, sampleRate })
  })

  it.each([
    ['ffmpeg stereo, 44.1 kHz', '121056e500', 44100],
    ['Apple stereo, 32 kHz', '1290', 32000],
    // It calls itself mono and plays in stereo, at twice the rate it is stored at.
    ['Apple HE-AAC v2', '138856e5a54880', 44100],
    ['Apple HE-AAC', '141056e5a8', 32000],
    ['HE-AAC v2 that says so up front', 'eb8a0800', 44100],
    // The same as Apple's mono at 22 kHz, so it can't be told.
    ['HE-AAC that doesn’t say so (from an .aac stream)', '1388', 22050],
  ])('stereo, or not certain: %s', (_, config, sampleRate) => {
    expect(readAacConfig(moov(config))).toEqual({ mono: false, sampleRate })
  })

  it('never throws on a header that is cut off or holds something else', () => {
    const whole = moov('1208')
    for (let n = 0; n < whole.length; n++) expect(readAacConfig(whole.subarray(0, n))).toBeNull()
    expect(readAacConfig(moov('1208', { handler: 'text' }))).toBeNull()
    expect(readAacConfig(moov(''))).toBeNull()
    expect(readAacConfig(moov('12'))).toBeNull()
    expect(readAacConfig(new Uint8Array(200).fill(7))).toBeNull()
  })
})
