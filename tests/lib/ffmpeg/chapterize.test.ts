import { describe, expect, it } from 'vitest'
import {
  buildChapterizeArgs,
  buildSegmentBoundaries,
  buildSegmentTimes,
  chapterLengthsMs,
  chaptersWithin,
  proposeEqualChapters,
} from '@/lib/ffmpeg/chapterize'

describe('chaptersWithin', () => {
  const ch = (startMs: number, title: string) => ({ startMs, title })

  it('keeps the chapters that start inside the file, in order', () => {
    expect(chaptersWithin([ch(20_000, 'B'), ch(0, 'A')], 30_000)).toEqual([ch(0, 'A'), ch(20_000, 'B')])
  })

  it('drops a chapter that starts at or past the end: it has no audio', () => {
    expect(chaptersWithin([ch(0, 'A'), ch(10_000, 'B'), ch(30_000, 'C'), ch(45_000, 'D')], 30_000)).toEqual([
      ch(0, 'A'),
      ch(10_000, 'B'),
    ])
  })

  it('always keeps the first chapter', () => {
    expect(chaptersWithin([ch(0, 'A')], 0)).toEqual([ch(0, 'A')])
  })
})

describe('chapterLengthsMs', () => {
  it('runs each chapter to the next start, and the last to the end of the file', () => {
    expect(chapterLengthsMs([0, 16_000, 33_000], 50_000)).toEqual([16_000, 17_000, 17_000])
  })

  it('works on a list that is not in order yet', () => {
    expect(chapterLengthsMs([0, 33_000, 16_000], 50_000)).toEqual([16_000, 17_000, 17_000])
  })

  it('gives no length for a bad time, a time past the end, or a time used twice', () => {
    expect(chapterLengthsMs([0, null, 60_000, 20_000, 20_000], 50_000)).toEqual([20_000, null, null, null, null])
  })

  it('leaves the last chapter open when the length of the file is unknown', () => {
    expect(chapterLengthsMs([0, 10_000], 0)).toEqual([10_000, null])
  })
})

describe('proposeEqualChapters', () => {
  it('splits into a fixed number of equal chapters', () => {
    expect(proposeEqualChapters(600000, { count: 4 })).toEqual([0, 150000, 300000, 450000])
  })

  it('splits at a fixed interval', () => {
    expect(proposeEqualChapters(300000, { intervalMs: 120000 })).toEqual([0, 120000, 240000])
  })

  it('never emits a marker at or past the end', () => {
    const starts = proposeEqualChapters(240000, { intervalMs: 120000 })
    expect(starts).toEqual([0, 120000])
    expect(Math.max(...starts)).toBeLessThan(240000)
  })

  it('falls back to a single chapter for unknown duration', () => {
    expect(proposeEqualChapters(0, { count: 5 })).toEqual([0])
  })
})

describe('buildSegmentBoundaries', () => {
  it('keeps the user chapters when none exceed the max segment length', () => {
    const b = buildSegmentBoundaries([0, 600_000, 1_200_000], 1_800_000, 3_600_000)
    expect(b).toEqual([0, 600_000, 1_200_000])
  })

  it('inserts extra splits so no segment exceeds the cap (few chapters)', () => {
    // one chapter over a 50-minute file, 20-minute cap → split at 20 and 40 min
    const b = buildSegmentBoundaries([0], 3_000_000, 1_200_000)
    expect(b).toEqual([0, 1_200_000, 2_400_000])
  })

  it('caps within each user chapter independently', () => {
    const b = buildSegmentBoundaries([0, 3_600_000], 5_400_000, 1_200_000)
    expect(b).toEqual([0, 1_200_000, 2_400_000, 3_600_000, 4_800_000])
  })

  it('makes no cut within a second of the one before: an MP3 piece of a few milliseconds has no audio', () => {
    // Exact marks can be this close; rounded to whole seconds they never were.
    expect(buildSegmentBoundaries([0, 5_998, 6_003, 6_990, 7_000, 9_000], 20_000)).toEqual([0, 5_998, 7_000, 9_000])
    expect(buildSegmentBoundaries([0, 400, 1_000], 20_000)).toEqual([0, 1_000])
  })

  it('always begins at 0 and ignores marks past the end', () => {
    const b = buildSegmentBoundaries([600_000, 9_999_000], 1_000_000, 3_600_000)
    expect(b[0]).toBe(0)
    expect(b).toEqual([0, 600_000])
  })
})

describe('buildSegmentTimes', () => {
  it('joins every boundary after the first as seconds', () => {
    expect(buildSegmentTimes([0, 1_200_000, 2_400_000])).toBe('1200.000,2400.000')
  })
})

describe('buildChapterizeArgs', () => {
  it('re-encodes to AAC with chapters and no cover (metadata index 1)', () => {
    const s = buildChapterizeArgs({ input: 'in.mp3', coverPath: null, metaPath: 'm.txt', bitrate: 64, output: 'out.m4b' }).join(' ')
    expect(s).toContain('-i in.mp3')
    expect(s).toContain('-map 0:a')
    expect(s).not.toContain('mjpeg')
    expect(s).toContain('-map_metadata 1')
    expect(s).toContain('-map_chapters 1')
    expect(s).toContain('-c:a aac')
    expect(s).toContain('-b:a 64k')
    expect(s).toContain('media_type=2')
    expect(s).toContain('+faststart')
  })

  it('embeds a cover as attached_pic at metadata index 2', () => {
    const s = buildChapterizeArgs({ input: 'in.mp3', coverPath: 'c.jpg', metaPath: 'm.txt', bitrate: 96, output: 'out.m4b' }).join(' ')
    expect(s).toContain('-i c.jpg')
    // Our own resized JPEG goes in as it is (cover.ts OWN_COVER_ARGS).
    expect(s).toContain('-map 1 -c:v copy -disposition:v attached_pic')
    expect(s).toContain('-map_metadata 2')
    expect(s).toContain('-map_chapters 2')
    expect(s).toContain('-b:a 96k')
  })
})
