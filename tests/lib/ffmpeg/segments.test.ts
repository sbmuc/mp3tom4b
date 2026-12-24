import { describe, expect, it } from 'vitest'
import { buildPieceEncodeArgs, buildSegmentBoundaries, piecesFromSplit } from '@/lib/ffmpeg/segments'

describe('buildSegmentBoundaries', () => {
  it('cuts at the chapter starts when none is longer than the cap', () => {
    expect(buildSegmentBoundaries([0, 600_000, 1_200_000], 1_800_000, 3_600_000)).toEqual([0, 600_000, 1_200_000])
    expect(buildSegmentBoundaries([0, 600_000, 1_200_000], 1_800_000)).toEqual([0, 600_000, 1_200_000])
  })

  it('makes extra cuts in long chapters, each counted from its own start', () => {
    // One chapter of 50 minutes, 20-minute cap.
    expect(buildSegmentBoundaries([0], 3_000_000, 1_200_000)).toEqual([0, 1_200_000, 2_400_000])
    expect(buildSegmentBoundaries([0, 3_600_000], 5_400_000, 1_200_000)).toEqual([0, 1_200_000, 2_400_000, 3_600_000, 4_800_000])
  })

  it('makes no extra cut for the last fraction of a second: that piece had no audio', () => {
    // A 20-minute MP3 is a few milliseconds longer than 20 minutes.
    expect(buildSegmentBoundaries([0], 1_200_010, 1_200_000)).toEqual([0])
    expect(buildSegmentBoundaries([0], 1_200_000, 1_200_000)).toEqual([0])
    expect(buildSegmentBoundaries([0], 3_600_026, 1_200_000)).toEqual([0, 1_200_000, 2_400_000])
    expect(buildSegmentBoundaries([0], 1_201_000, 1_200_000)).toEqual([0, 1_200_000])
    // Nor right before the next chapter.
    expect(buildSegmentBoundaries([0, 1_200_300], 2_000_000, 1_200_000)).toEqual([0, 1_200_300])
  })

  it('makes no cut within a second of the one before', () => {
    // Exact marks can be this close; rounded to whole seconds they never were.
    expect(buildSegmentBoundaries([0, 5_998, 6_003, 6_990, 7_000, 9_000], 20_000)).toEqual([0, 5_998, 7_000, 9_000])
    expect(buildSegmentBoundaries([0, 400, 1_000], 20_000)).toEqual([0, 1_000])
  })

  it('makes no cut in the last second, where some books have a mark for the end', () => {
    expect(buildSegmentBoundaries([0, 9_000, 19_500], 20_000)).toEqual([0, 9_000])
    expect(buildSegmentBoundaries([0, 9_000, 20_000, 99_000], 20_000)).toEqual([0, 9_000])
  })

  it('begins at 0 and goes by the marks alone when the length is not known', () => {
    expect(buildSegmentBoundaries([600_000], 1_000_000, 3_600_000)).toEqual([0, 600_000])
    expect(buildSegmentBoundaries([600_000, 5_000_000], 0, 1_200_000)).toEqual([0, 600_000, 5_000_000])
  })
})

describe('piecesFromSplit', () => {
  const file = (startMs: number, endMs: number) => ({ startMs, endMs, data: new Blob([`${startMs}`]) })

  it('gives every piece the sound before it, which is the end of the piece before', () => {
    const first = file(0, 5_500)
    const runUp2 = file(5_500, 6_010)
    const second = file(6_010, 11_500)
    const runUp3 = file(11_500, 12_004)
    const third = file(12_004, 20_000)
    expect(piecesFromSplit([first, runUp2, second, runUp3, third])).toEqual([
      { startMs: 0, lengthMs: 6_010, runUpMs: 0, files: [first, runUp2] },
      { startMs: 6_010, lengthMs: 5_994, runUpMs: 510, files: [runUp2, second, runUp3] },
      { startMs: 12_004, lengthMs: 7_996, runUpMs: 504, files: [runUp3, third] },
    ])
  })

  it('leaves the pieces out that a source shorter than its tags say has no sound for', () => {
    const whole = file(0, 4_000)
    expect(piecesFromSplit([whole])).toEqual([{ startMs: 0, lengthMs: 4_000, runUpMs: 0, files: [whole] }])
    // It ends within a run-up: that is the end of the first piece, not the start of a second.
    const long = file(0, 5_500)
    const rest = file(5_500, 5_700)
    expect(piecesFromSplit([long, rest])).toEqual([{ startMs: 0, lengthMs: 5_700, runUpMs: 0, files: [long, rest] }])
  })
})

describe('buildPieceEncodeArgs', () => {
  const args = (o: Partial<Parameters<typeof buildPieceEncodeArgs>[0]>) =>
    buildPieceEncodeArgs({ list: 'list.txt', output: 'out.m4a', bitrate: 96, runUpMs: 0, lengthMs: null, ...o })
  const filters = (a: string[]) => (a.includes('-af') ? a[a.indexOf('-af') + 1] : null)

  it('encodes the files in the list to AAC at the chosen bitrate, counting time from the samples', () => {
    const a = args({})
    expect(a.join(' ')).toContain('-f concat -i list.txt -vn')
    expect(a.join(' ')).toContain('-async -1 -c:a aac -b:a 96k')
    expect(a.at(-1)).toBe('out.m4a')
    expect(filters(a)).toBeNull()
  })

  it('leaves out the run-up, and what comes after the piece', () => {
    expect(filters(args({ runUpMs: 510, lengthMs: 5_994 }))).toBe("aselect='gte(t,0.509000)*lt(t,6.503000)'")
    expect(filters(args({ runUpMs: 0, lengthMs: 6_010 }))).toBe("aselect='lt(t,6.009000)'")
    // The last piece goes on to the end of the source, also when that is later than its tags say.
    expect(filters(args({ runUpMs: 504 }))).toBe("aselect='gte(t,0.503000)'")
  })

  it('mixes to mono after that, so the check of the mix only hears the piece', () => {
    expect(filters(args({ runUpMs: 510, lengthMs: 5_994, mix: 'MIX' }))).toMatch(/^aselect=.*,MIX$/)
    expect(filters(args({ mix: 'MIX' }))).toBe('MIX')
  })
})
