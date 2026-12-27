// @vitest-environment node
/**
 * ffmpeg refuses an MP3 with less than two frames of sound after its length
 * header, and that ends the whole conversion: in Dec 2026 a book of 231 files
 * most likely stopped on one three times, each time near the end. Such a file
 * is now marked when it's added. This holds what the page takes for "no sound"
 * against what the shipped core refuses, file by file.
 */
import { describe, expect, it } from 'vitest'
import { extractMetadata } from '@/lib/audio/metadata'
import { parseFrame } from '@/lib/audio/mp3Length'
import { buildEncodeArgs } from '@/lib/ffmpeg/concatPlan'
import { NodeFFmpeg } from './nodeFFmpeg'

const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))

describe('an MP3 without sound', () => {
  it('is what the engine refuses, and nothing else is', async () => {
    const ff = await NodeFFmpeg.create()
    const tone = async (name: string, args: string[]) => {
      const { ret } = await ff.run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k', ...args, name])
      expect(ret).toBe(0)
      return new Uint8Array((await ff.readFile(name)) as Uint8Array)
    }
    const whole = await tone('whole.mp3', ['-id3v2_version', '0'])
    const bare = await tone('bare.mp3', ['-id3v2_version', '0', '-write_xing', '0'])
    const tagged = await tone('tagged.mp3', ['-id3v2_version', '3', '-metadata', 'title=The End', '-metadata', 'album=A Book'])
    // Where each frame starts: in `whole`, the first one is the length header.
    const starts = [0]
    while (starts[starts.length - 1] < whole.length) starts.push(starts[starts.length - 1] + parseFrame(whole, starts[starts.length - 1])!.length)
    const header = whole.subarray(0, starts[1])
    const id3v2 = tagged.subarray(0, Buffer.from(tagged).indexOf(header.subarray(0, 4)))
    const id3v1 = join(new TextEncoder().encode('TAG'), new Uint8Array(125))
    const zeros = (n: number) => new Uint8Array(n)

    const cases: Array<[what: string, bytes: Uint8Array, sound: boolean]> = [
      ['only the header', header, false],
      ['the header between tags', join(id3v2, header, id3v1), false],
      ['the header and one frame', whole.subarray(0, starts[2]), false],
      ['the header, one frame and a tag', join(whole.subarray(0, starts[2]), id3v1), false],
      ['the header and 50 kB of zeros', join(header, zeros(50_000)), false],
      ['the header and 300 kB of zeros', join(header, zeros(300_000)), false],
      ['one frame, no header', join(bare.subarray(0, parseFrame(bare, 0)!.length), id3v1), false],
      ['the header, one frame and the start of the next', whole.subarray(0, starts[2] + 4), true],
      ['the header and two frames', whole.subarray(0, starts[3]), true],
      ['the header, 100 kB of zeros and the rest', join(header, zeros(100_000), whole.subarray(starts[1])), true],
      ['the whole file', whole, true],
      ['the whole file, without a header', bare, true],
    ]
    for (const [what, bytes, sound] of cases) {
      const { noSound } = await extractMetadata(new File([new Uint8Array(bytes)], 'x.mp3'))
      expect(noSound, `${what}: marked`).toBe(!sound)
      await ff.writeFile('x.mp3', new Uint8Array(bytes))
      const args = buildEncodeArgs({ input: 'x.mp3', output: 'x.m4a', bitrate: 64, target: { sampleRate: 44100, channels: 2 } })
      expect((await ff.run(args)).ret === 0, `${what}: the engine takes it`).toBe(sound)
    }
  })
})
