import { describe, expect, it } from 'vitest'
import {
  aacCeilingKbps,
  bitrateAdvice,
  effectiveKbps,
  estimateOutputBytes,
  formatEstimatedSize,
  canCompress,
  compressShrinks,
  defaultCompressBitrate,
  keptKbps,
  keptTrebleKHz,
  LIKELY_TOO_BIG_BYTES,
  lowSourceKbps,
  monoTreble,
  suggestBitrate,
} from '@/lib/audio/bitrate'

describe('suggestBitrate', () => {
  it('returns 64 when no files are present', () => {
    expect(suggestBitrate({ files: [], genre: 'Audiobook' })).toBe(64)
    expect(suggestBitrate({ files: [], genre: 'Podcast' })).toBe(64)
  })

  it('returns 64 for low-bitrate spoken-word inputs regardless of genre', () => {
    const files = [{ sourceBitrateKbps: 32 }, { sourceBitrateKbps: 64 }]
    expect(suggestBitrate({ files, genre: 'Audiobook' })).toBe(64)
    expect(suggestBitrate({ files, genre: 'Podcast' })).toBe(64)
  })

  it('keeps 64 for lossless source when genre is Audiobook (spoken word does not need bumping)', () => {
    const files = [{ sourceLossless: true }]
    expect(suggestBitrate({ files, genre: 'Audiobook' })).toBe(64)
  })

  it('bumps to 96 for lossless source on non-audiobook genres', () => {
    const files = [{ sourceLossless: true, sourceBitrateKbps: 1411 }]
    expect(suggestBitrate({ files, genre: 'Podcast' })).toBe(96)
    expect(suggestBitrate({ files, genre: 'Lecture' })).toBe(96)
    expect(suggestBitrate({ files, genre: 'Other' })).toBe(96)
  })

  it('bumps to 96 when any source is above 256 kbps and genre is not Audiobook', () => {
    const files = [{ sourceBitrateKbps: 128 }, { sourceBitrateKbps: 320 }]
    expect(suggestBitrate({ files, genre: 'Other' })).toBe(96)
  })

  it('does not bump when sources are exactly at 256 kbps', () => {
    const files = [{ sourceBitrateKbps: 256 }]
    expect(suggestBitrate({ files, genre: 'Other' })).toBe(64)
  })

  it('matches low-bitrate books instead of doubling them', () => {
    // The owner's Order of the Phoenix: 32 kbps MPEG-2 MP3s came out at 64, twice the size.
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 32 }, { sourceBitrateKbps: 32 }], genre: 'Audiobook' })).toBe(32)
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 40 }], genre: 'Podcast' })).toBe(48)
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 48 }], genre: 'Audiobook' })).toBe(48)
  })

  it('keeps 64 when one file is above 48, lossless, or of unknown bitrate', () => {
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 32 }, { sourceBitrateKbps: 56 }], genre: 'Audiobook' })).toBe(64)
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 32 }, { sourceLossless: true }], genre: 'Audiobook' })).toBe(64)
    expect(suggestBitrate({ files: [{ sourceBitrateKbps: 32 }, {}], genre: 'Audiobook' })).toBe(64)
  })
})

describe('lowSourceKbps', () => {
  it('is the highest bitrate when every file is lossy at 48 or less', () => {
    expect(lowSourceKbps([{ sourceBitrateKbps: 24 }, { sourceBitrateKbps: 32 }])).toBe(32)
    expect(lowSourceKbps([{ sourceBitrateKbps: 64 }])).toBeNull()
    expect(lowSourceKbps([])).toBeNull()
  })
})

describe('keptKbps', () => {
  it("is the AAC files' average by length, the bitrate an M4B joined from them keeps", () => {
    // Issue #32: 64 kbps picked, 69 and 55 came out: the files were joined as they were.
    expect(keptKbps([{ sourceBitrateKbps: 69, duration: 3600 }])).toBe(69)
    expect(keptKbps([{ sourceBitrateKbps: 50, duration: 3000 }, { sourceBitrateKbps: 80, duration: 1000 }])).toBe(58)
  })

  it('is unknown when a file has no bitrate or length', () => {
    expect(keptKbps([])).toBeNull()
    expect(keptKbps([{ sourceBitrateKbps: 69, duration: null }])).toBeNull()
    expect(keptKbps([{ sourceBitrateKbps: undefined, duration: 60 }])).toBeNull()
  })
})

describe('compressor settings', () => {
  it('starts at 64, or lower when the book is already at about 64', () => {
    expect(defaultCompressBitrate(128)).toBe(64)
    expect(defaultCompressBitrate(null)).toBe(64)
    expect(defaultCompressBitrate(64)).toBe(48)
    expect(defaultCompressBitrate(50)).toBe(32)
  })

  it('only offers a setting that makes the book noticeably smaller', () => {
    expect(compressShrinks(32, 33)).toBe(false)
    expect(compressShrinks(48, 64)).toBe(true)
    expect(compressShrinks(64, 64)).toBe(false)
    expect(canCompress(33)).toBe(false)
    expect(canCompress(40)).toBe(true)
  })
})

describe('estimateOutputBytes', () => {
  it('returns 0 for non-positive duration', () => {
    expect(estimateOutputBytes(0, 64)).toBe(0)
    expect(estimateOutputBytes(-10, 64)).toBe(0)
  })

  it('computes bytes as bitrate × duration / 8', () => {
    // 64 kbps × 60 s = 3,840,000 bits = 480,000 bytes
    expect(estimateOutputBytes(60, 64)).toBe(480_000)
    // 128 kbps × 3600 s = 460,800,000 bits = 57,600,000 bytes
    expect(estimateOutputBytes(3600, 128)).toBe(57_600_000)
  })
})

describe('formatEstimatedSize', () => {
  it('returns empty string for non-positive bytes', () => {
    expect(formatEstimatedSize(0)).toBe('')
    expect(formatEstimatedSize(-1)).toBe('')
  })

  it('shows KB under 1 MB', () => {
    expect(formatEstimatedSize(500_000)).toBe('~488 KB')
  })

  it('shows MB between 1 MB and 1 GB', () => {
    expect(formatEstimatedSize(57_600_000)).toBe('~55 MB')
  })

  it('shows GB above 1 GB', () => {
    expect(formatEstimatedSize(2 * 1024 * 1024 * 1024)).toBe('~2.0 GB')
  })
})

describe('what the encoder reaches', () => {
  it('tops out by sample rate, whatever the setting', () => {
    expect(aacCeilingKbps({ sampleRate: 22050, channels: 2 })).toBe(112)
    expect(aacCeilingKbps({ sampleRate: 44100, channels: 1 })).toBe(202)
    expect(effectiveKbps(256, { sampleRate: 22050, channels: 2 })).toBe(112)
    expect(effectiveKbps(64, { sampleRate: 22050, channels: 2 })).toBe(64)
    expect(effectiveKbps(256, { sampleRate: 48000, channels: 2 })).toBe(243)
  })
})

describe('the treble that stays', () => {
  it('goes by the bitrate per channel, up to half the sample rate', () => {
    expect(keptTrebleKHz(64, { sampleRate: 44100, channels: 2 })).toBe(12.25)
    expect(keptTrebleKHz(64, { sampleRate: 44100, channels: 1 })).toBe(17.25)
    expect(keptTrebleKHz(32, { sampleRate: 48000, channels: 2 })).toBe(4)
    expect(keptTrebleKHz(256, { sampleRate: 44100, channels: 1 })).toBe(22)
    expect(keptTrebleKHz(64, { sampleRate: 22050, channels: 1 })).toBeCloseTo(11.025, 3)
  })

  it('says what mono adds at the low settings', () => {
    expect(monoTreble(64, 44100)).toEqual({ mono: 17, stereo: 12 })
    expect(monoTreble(48, 44100)).toEqual({ mono: 16, stereo: 8 })
    expect(monoTreble(32, 48000)).toEqual({ mono: 12, stereo: 4 })
    expect(monoTreble(48, 22050)).toEqual({ mono: 11, stereo: 8 })
  })

  it('says nothing where stereo keeps as much, or all there is in speech', () => {
    expect(monoTreble(64, 22050)).toBeNull()
    expect(monoTreble(96, 44100)).toBeNull()
  })
})

describe('bitrateAdvice', () => {
  const mp3 = (kbps: number, rate = 44100, ch: 1 | 2 = 2) => ({ sourceBitrateKbps: kbps, sourceLossless: false, sourceSampleRate: rate, sourceChannels: ch })

  it('points a low-bitrate book to the lower settings', () => {
    expect(bitrateAdvice(64, [mp3(32, 22050, 1)])).toEqual({ reason: 'source', enough: 32, sourceKbps: 32 })
  })

  it('says nothing when the setting suits the files', () => {
    expect(bitrateAdvice(64, [mp3(64), mp3(64)])).toBeNull()
    expect(bitrateAdvice(128, [mp3(128)])).toBeNull()
    expect(bitrateAdvice(256, [])).toBeNull()
  })

  it('says when the files hold less than the setting', () => {
    // The owner's case: 64 kbps MP3s converted at 256.
    expect(bitrateAdvice(256, [mp3(64), mp3(64)])).toEqual({ reason: 'source', enough: 64, sourceKbps: 64 })
    // Mixed: the highest file counts; a little above an option rounds up to the next.
    expect(bitrateAdvice(192, [mp3(32), mp3(80)])).toEqual({ reason: 'source', enough: 96, sourceKbps: 80 })
  })

  it('says when the sample rate caps the encoder', () => {
    // Lossless at 22 kHz: the file isn't the limit, the encoder is (~112 kbps).
    const wav = { sourceBitrateKbps: 706, sourceLossless: true, sourceSampleRate: 22050, sourceChannels: 2 as const }
    expect(bitrateAdvice(256, [wav])).toEqual({ reason: 'sample_rate', enough: 128, sampleRate: 22050, ceilingKbps: 112 })
    expect(bitrateAdvice(128, [wav])).toBeNull()
    // One channel tops out a little lower.
    expect(bitrateAdvice(256, [wav], true)).toMatchObject({ enough: 128, ceilingKbps: 100 })
  })

  it('names the tighter limit when both apply', () => {
    // 32 kbps MP3s at 22 kHz: the files (64 is enough) before the encoder (128).
    expect(bitrateAdvice(256, [mp3(32, 22050, 1)])?.reason).toBe('source')
  })

  it("judges by the sample rate alone when a file's bitrate isn't known", () => {
    const unknown = (rate: number) => ({ sourceBitrateKbps: undefined, sourceLossless: false, sourceSampleRate: rate, sourceChannels: 2 as const })
    expect(bitrateAdvice(256, [unknown(22050)])?.reason).toBe('sample_rate')
    // At 44.1 kHz stereo 256 still gives a little more than 192 (~223 kbps).
    expect(bitrateAdvice(256, [unknown(44100)])).toBeNull()
  })
})

describe('LIKELY_TOO_BIG_BYTES', () => {
  it('sits between what worked (2.0 GB) and what failed (~3.8 GB)', () => {
    const gb = 1024 * 1024 * 1024
    // 41 h at 256 kbps on 44.1 kHz stereo (~223 kbps out): the ~3.8 GB that failed.
    expect(estimateOutputBytes(41 * 3600, 223)).toBeGreaterThan(LIKELY_TOO_BIG_BYTES)
    // 50 h at ~89 kbps: the 1.87 GB book that came together.
    expect(1.87 * gb).toBeLessThan(LIKELY_TOO_BIG_BYTES)
  })
})
