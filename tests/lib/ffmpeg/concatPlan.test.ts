import { describe, expect, it } from 'vitest'
import {
  allKnown,
  audioStreamSignature,
  buildEncodeArgs,
  buildTimedConcatList,
  canCopyStreams,
  copySegmentExtension,
  mayStreamCopy,
  parseSegmentList,
  parseSegmentStarts,
  pickEncodeTarget,
  placeFiles,
  remapThroughSegments,
} from '@/lib/ffmpeg/concatPlan'

const file = (name: string) => new File([new Uint8Array(0)], name)

describe('pickEncodeTarget', () => {
  it('keeps a uniform set as it is', () => {
    expect(pickEncodeTarget([
      { sourceSampleRate: 44100, sourceChannels: 2 },
      { sourceSampleRate: 44100, sourceChannels: 2 },
    ])).toEqual({ sampleRate: 44100, channels: 2 })
  })

  it('takes the highest rate and goes stereo when any source is stereo', () => {
    expect(pickEncodeTarget([
      { sourceSampleRate: 22050, sourceChannels: 1 },
      { sourceSampleRate: 48000, sourceChannels: 2 },
    ])).toEqual({ sampleRate: 48000, channels: 2 })
  })

  it('stays mono only when every source is known to be mono', () => {
    expect(pickEncodeTarget([{ sourceChannels: 1 }, { sourceChannels: 1 }]).channels).toBe(1)
    expect(pickEncodeTarget([{ sourceChannels: 1 }, {}]).channels).toBe(2)
  })

  it('goes mono when asked for, whatever the sources are', () => {
    expect(pickEncodeTarget([{ sourceSampleRate: 44100, sourceChannels: 2 }], true)).toEqual({ sampleRate: 44100, channels: 1 })
  })

  it('caps hi-res sources at 48 kHz and snaps odd rates up to a standard one', () => {
    expect(pickEncodeTarget([{ sourceSampleRate: 96000 }]).sampleRate).toBe(48000)
    expect(pickEncodeTarget([{ sourceSampleRate: 37800 }]).sampleRate).toBe(44100)
  })

  it('falls back to 44.1 kHz stereo when nothing is known', () => {
    expect(pickEncodeTarget([{}, {}])).toEqual({ sampleRate: 44100, channels: 2 })
  })
})

describe('buildEncodeArgs', () => {
  it('pins sample rate and channels on every part', () => {
    const args = buildEncodeArgs({ input: 'in.mp3', output: 'enc_0.m4a', bitrate: 64, target: { sampleRate: 48000, channels: 1 } })
    expect(args).toEqual(['-hide_banner', '-i', 'in.mp3', '-vn', '-c:a', 'aac', '-b:a', '64k', '-ar', '48000', '-ac', '1', 'enc_0.m4a'])
  })

  it('trims first and then mixes, in one filter chain', () => {
    const o = { input: 'in.mp3', output: 'enc_0.m4a', bitrate: 64, target: { sampleRate: 44100, channels: 1 } } as const
    const filters = (args: string[]) => args.filter((_, i) => args[i - 1] === '-af')
    expect(filters(buildEncodeArgs({ ...o, mix: 'mix' }))).toEqual(['mix'])
    expect(filters(buildEncodeArgs({ ...o, trim: { startSec: 5, endSec: 7.5 }, mix: 'mix' }))).toEqual([
      'atrim=start=5.000000:end=7.500000,asetpts=PTS-STARTPTS,mix',
    ])
    expect(filters(buildEncodeArgs({ ...o, trim: { startSec: 5, endSec: null } }))).toEqual([
      'atrim=start=5.000000,asetpts=PTS-STARTPTS',
    ])
  })
})

describe('mayStreamCopy', () => {
  const aac = (kbps: number, name = 'a.m4a') => ({
    file: file(name), sourceCodec: 'MPEG-4/AAC', sourceLossless: false, sourceBitrateKbps: kbps,
  })

  it('allows AAC .m4a inputs at or below the chosen bitrate (with VBR headroom)', () => {
    expect(mayStreamCopy([aac(64), aac(70)], 64)).toBe(true)
  })

  it('re-encodes when a source is above the chosen bitrate, so the choice is honoured', () => {
    expect(mayStreamCopy([aac(64), aac(256)], 64)).toBe(false)
  })

  it('never copies ALAC, non-m4a, or files with an unknown codec/bitrate', () => {
    expect(mayStreamCopy([{ ...aac(64), sourceCodec: 'ALAC', sourceLossless: true }], 256)).toBe(false)
    expect(mayStreamCopy([aac(64, 'a.mp4'), aac(64)], 64)).toBe(false)
    expect(mayStreamCopy([{ ...aac(64), sourceCodec: undefined }], 64)).toBe(false)
    expect(mayStreamCopy([{ ...aac(64), sourceBitrateKbps: undefined }], 64)).toBe(false)
  })

  it('is false for an empty list', () => {
    expect(mayStreamCopy([], 64)).toBe(false)
  })
})

describe('audioStreamSignature + canCopyStreams', () => {
  const log = (desc: string) => [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'enc_0.m4a':",
    '  Duration: 00:00:01.00, start: 0.000000, bitrate: 68 kb/s',
    `  Stream #0:0[0x1](und): Audio: ${desc} (default)`,
  ]

  it('keeps codec, profile, rate and layout; drops sample format and bitrate', () => {
    expect(audioStreamSignature(log('aac (LC) (mp4a / 0x6134706D), 22050 Hz, mono, fltp, 58 kb/s')))
      .toBe('aac (LC) (mp4a / 0x6134706D), 22050 Hz, mono')
  })

  it('returns null when there is no audio stream line', () => {
    expect(audioStreamSignature(['At least one output file must be specified'])).toBeNull()
  })

  it('allows a copy-join only for identical AAC signatures', () => {
    const stereo = 'aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo'
    expect(canCopyStreams([stereo, stereo])).toBe(true)
    // same bitrate differences are fine — they aren't in the signature
    expect(canCopyStreams([stereo, 'aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono'])).toBe(false)
    expect(canCopyStreams([stereo, 'aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo'])).toBe(false)
    expect(canCopyStreams([stereo, 'aac (HE-AAC) (mp4a / 0x6134706D), 44100 Hz, stereo'])).toBe(false)
    expect(canCopyStreams(['alac (alac / 0x63616C61), 44100 Hz, stereo'])).toBe(false)
    expect(canCopyStreams([stereo, null])).toBe(false)
    expect(canCopyStreams([])).toBe(false)
  })
})

describe('buildTimedConcatList', () => {
  it('writes each part with its exact decoded length', () => {
    expect(buildTimedConcatList([
      { name: 'enc_0.m4a', durationSec: 147456 / 44100 },
      { name: 'enc_1.m4a', durationSec: 2.5 },
    ])).toBe("file 'enc_0.m4a'\nduration 3.343673\nfile 'enc_1.m4a'\nduration 2.500000\n")
  })

  it('leaves the duration out for a part whose length is unknown', () => {
    expect(buildTimedConcatList([{ name: 'enc_0.m4a', durationSec: null }])).toBe("file 'enc_0.m4a'\n")
  })
})

describe('parseSegmentStarts', () => {
  const csv = 'ch_seg_000.mp3,0.000000,3.317551\nch_seg_001.mp3,3.317551,8.019592\nch_seg_002.mp3,8.019592,10.031020\n'

  it('reads where each piece really starts, in ms', () => {
    const starts = parseSegmentStarts(csv, 3)!
    expect(starts[0]).toBe(0)
    expect(starts[1]).toBeCloseTo(3317.551, 6)
    expect(starts[2]).toBeCloseTo(8019.592, 6)
  })

  it('copes with commas in the file name', () => {
    expect(parseSegmentStarts('a,b.m4a,1.5,2.0\n', 1)).toEqual([1500])
  })

  it('returns null when the row count does not match or a time is unreadable', () => {
    expect(parseSegmentStarts(csv, 4)).toBeNull()
    expect(parseSegmentStarts('x.m4a,abc,1\n', 1)).toBeNull()
    expect(parseSegmentStarts('', 1)).toBeNull()
  })
})

describe('parseSegmentList', () => {
  it('reads where each piece starts and ends, in ms', () => {
    const csv = 'ch_seg_000.mp3,0.000000,10.031000\nch_seg_001.mp3,10.031000,20.010000\n'
    expect(parseSegmentList(csv)).toEqual([
      { startMs: 0, endMs: 10_031 },
      { startMs: 10_031, endMs: 20_010 },
    ])
  })

  it('lists only the pieces made: a split time past the end of the file gets none', () => {
    // Asked for cuts at 10 s and 45 s in a file that ends at 30 s.
    const csv = 'ch_seg_000.mka,0.000000,10.000000\nch_seg_001.mka,10.000000,30.000000\n'
    expect(parseSegmentList(csv)?.at(-1)?.endMs).toBe(30_000)
    expect(parseSegmentList(csv)).toHaveLength(2)
  })

  it('is null for an empty list or a row it cannot read', () => {
    expect(parseSegmentList('')).toBeNull()
    expect(parseSegmentList('x.mka,abc,1\n')).toBeNull()
    expect(parseSegmentList('x.mka,5,2\n')).toBeNull()
  })
})

describe('copySegmentExtension', () => {
  it('writes the pieces of an M4B or M4A as .mp4, whose muxer takes MP3 too', () => {
    expect(copySegmentExtension('m4b')).toBe('mp4')
    expect(copySegmentExtension('.M4A')).toBe('mp4')
  })

  it('writes .weba as .webm, which has a muxer', () => {
    expect(copySegmentExtension('weba')).toBe('webm')
  })

  it('keeps every other extension', () => {
    for (const ext of ['mp3', 'wav', 'flac', 'ogg', 'opus', 'aac', 'aiff', 'wma', 'mp4', 'oga', 'webm', 'mka', 'mp2']) {
      expect(copySegmentExtension(ext)).toBe(ext)
    }
  })
})

describe('remapThroughSegments', () => {
  // pieces start at 0 / 3000 / 5000 ms; after re-encoding they decode to
  // 3.04 s / 2.03 s / 4.05 s
  const boundaries = [0, 3000, 5000]
  const decoded = [3.04, 2.03, 4.05]

  it('puts a piece start after the decoded length of the pieces before it', () => {
    expect(remapThroughSegments(0, boundaries, decoded)).toBe(0)
    expect(remapThroughSegments(3000, boundaries, decoded)).toBeCloseTo(3040, 9)
    expect(remapThroughSegments(5000, boundaries, decoded)).toBeCloseTo(5070, 9)
  })

  it('keeps the offset of a time inside its piece', () => {
    expect(remapThroughSegments(4000, boundaries, decoded)).toBeCloseTo(4040, 9)
  })

  it('maps a mark just before a late cut into the previous piece, never past its sound', () => {
    // the cut for a 3000 ms mark really happened at 3018 ms (next packet)
    expect(remapThroughSegments(3000, [0, 3018, 5000], decoded)).toBe(3000)
  })

  it('stays inside its piece when that came out much shorter', () => {
    // the first piece is damaged: 1.2 s of its 3 s could be decoded
    expect(remapThroughSegments(2900, boundaries, [1.2, 2.03, 4.05])).toBe(1200)
    expect(remapThroughSegments(3000, boundaries, [1.2, 2.03, 4.05])).toBe(1200)
    expect(remapThroughSegments(3500, boundaries, [1.2, 2.03, 4.05])).toBe(1700)
  })
})

describe('placeFiles', () => {
  const whole = (file: number, decodedSec: number | null) => ({ file, startSec: 0, decodedSec })

  it('puts each file after the decoded length of the ones before it, with the chapters inside it', () => {
    const placed = placeFiles(
      [
        { durationMs: 3000, ownStartsMs: [] },
        { durationMs: 5000, ownStartsMs: [0, 2000] },
        { durationMs: 1000, ownStartsMs: [] },
      ],
      [whole(0, 3.04), whole(1, 5.03), whole(2, 1.02)],
    )
    expect(placed.map((p) => p.startMs)).toEqual([0, 3040, 8070])
    expect(placed.map((p) => p.lengthMs)).toEqual([3040, 5030, 1020])
    expect(placed.map((p) => p.ownStartsMs)).toEqual([[], [3040, 5040], []])
  })

  it('counts every join before a chapter in a file that was cut in pieces', () => {
    const [, long] = placeFiles(
      [
        { durationMs: 1000, ownStartsMs: [] },
        { durationMs: 9000, ownStartsMs: [0, 2500, 3000, 7000] },
      ],
      [
        whole(0, 1),
        { file: 1, startSec: 0, decodedSec: 3.04 },
        { file: 1, startSec: 3, decodedSec: 2.03 },
        { file: 1, startSec: 5, decodedSec: 4.05 },
      ],
    )
    expect(long.lengthMs).toBeCloseTo(9120, 6)
    expect(long.ownStartsMs.map(Math.round)).toEqual([1000, 3500, 4040, 8070])
  })

  it('goes by the length a file says it has when a decoded length is unknown', () => {
    const placed = placeFiles(
      [
        { durationMs: 3000, ownStartsMs: [0, 1000] },
        { durationMs: 5000, ownStartsMs: [0, 2000] },
      ],
      [whole(0, null), whole(1, 5.03)],
    )
    expect(placed).toEqual([
      { startMs: 0, lengthMs: 3000, ownStartsMs: [0, 1000] },
      { startMs: 3000, lengthMs: 5030, ownStartsMs: [3000, 5000] },
    ])
  })
})

describe('allKnown', () => {
  it('passes a complete list through and rejects a list with a gap', () => {
    expect(allKnown([1, 2])).toEqual([1, 2])
    expect(allKnown([1, null])).toBeNull()
  })
})
