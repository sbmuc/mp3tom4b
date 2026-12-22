// @vitest-environment node
/**
 * "Detect from silence" against the real ffmpeg-core: the pauses it finds, and
 * that one scan for short pauses serves every other setting.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)
vi.mock('@ffmpeg/util', () => ({
  fetchFile: async (f: Blob) => new Uint8Array(await f.arrayBuffer()),
}))

import { SCAN_GAP_MS, chaptersAtPauses, scanForPauses, type Silence } from '@/lib/ffmpeg/silence'
import { NodeFFmpeg } from './nodeFFmpeg'

/** Pauses (start and end in seconds) in a 60 s tone, one too short to count. */
const PAUSES = [[8, 8.7], [15, 18], [24, 24.3], [32, 33.2], [44, 46]] as const
const DURATION_MS = 60_000
let file: File

beforeAll(async () => {
  const ff = await NodeFFmpeg.create()
  const quiet = PAUSES.map(([a, b]) => `between(t,${a},${b})`).join('+')
  await ff.run(['-f', 'lavfi', '-i', `aevalsrc='sin(2*PI*300*t)/4*(1-min(1,${quiet}))':s=22050:d=60`, '-c:a', 'libmp3lame', '-b:a', '64k', 'pauses.mp3'])
  file = new File([new Uint8Array(await ff.readFile('pauses.mp3'))], 'Pauses.MP3')
})

const longerThan = (pauses: Silence[], ms: number) => pauses.filter((p) => p.endMs - p.startMs >= ms)

describe('scanForPauses', () => {
  it('finds the pauses where they are, and reports its progress', async () => {
    const progress: number[] = []
    const scan = await scanForPauses(file, { minGapMs: SCAN_GAP_MS, durationMs: DURATION_MS }, (p) => progress.push(p.percent))
    const expected = PAUSES.filter(([a, b]) => b - a >= 0.5)
    expect(scan.pauses).toHaveLength(expected.length)
    scan.pauses.forEach((p, i) => {
      expect(Math.abs(p.startMs - expected[i][0] * 1000)).toBeLessThan(80)
      expect(Math.abs(p.endMs - expected[i][1] * 1000)).toBeLessThan(80)
    })
    expect(progress.at(-1)).toBe(100)
    // The longest two (3 s and 2 s), not the first two.
    expect(chaptersAtPauses(scan.pauses, DURATION_MS, { count: 3 }).starts).toEqual([0, 17_000, 45_000])
  })

  it('finds the same long pauses as a scan for only those', async () => {
    const fine = await scanForPauses(file, { minGapMs: SCAN_GAP_MS, durationMs: DURATION_MS })
    for (const minGapMs of [1000, 1500, 2500]) {
      const own = await scanForPauses(file, { minGapMs, durationMs: DURATION_MS })
      expect(own.pauses).toEqual(longerThan(fine.pauses, minGapMs))
      expect(own.pauses.length).toBeGreaterThan(0)
    }
  })

  it('fails on a file ffmpeg cannot read, instead of saying it has no pauses', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const labels: string[] = []
    const broken = new File([new Uint8Array(5000).fill(1)], 'broken.mp3')
    await expect(scanForPauses(broken, { minGapMs: SCAN_GAP_MS, durationMs: DURATION_MS }, (p) => labels.push(p.status))).rejects.toThrow()
    expect(labels.at(-1)).toBe('error')
    error.mockRestore()
  })
})
