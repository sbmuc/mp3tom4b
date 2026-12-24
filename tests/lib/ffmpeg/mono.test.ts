import { describe, expect, it, vi } from 'vitest'
import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { channelsCancelOut, MONO_MIX, MONO_MIX_RIGHT_TURNED_OVER, runEncode } from '@/lib/ffmpeg/mono'

const stream = (layout: string) => `  Stream #0:0: Audio: mp3, 44100 Hz, ${layout}, fltp, 128 kb/s`
const out = '  Stream #0:0: Audio: aac (LC), 44100 Hz, mono, fltp, 64 kb/s'
const level = (filter: number, dB: string) => `[Parsed_astats_${filter} @ 0x7f8a2c0] RMS level dB: ${dB}`
const run = (layout: string, before: string, after: string) => [stream(layout), out, level(0, before), level(2, after)]

// The levels are measured ones: five minutes of a real book, as it is and rewired.
describe('channelsCancelOut', () => {
  it('sees a right channel that is the left one upside down', () => {
    expect(channelsCancelOut(run('stereo', '-18.377623', '-inf'))).toBe(true)
    expect(channelsCancelOut(run('stereo', '-20.0', '-32.2'))).toBe(true) // and quieter
    expect(channelsCancelOut(run('2 channels', '-18.4', '-91.0'))).toBe(true)
  })

  it('leaves everything else alone', () => {
    expect(channelsCancelOut(run('stereo', '-19.2', '-20.5'))).toBe(false) // real stereo
    expect(channelsCancelOut(run('stereo', '-21.3', '-21.3'))).toBe(false) // the same left and right
    expect(channelsCancelOut(run('stereo', '-21.4', '-24.4'))).toBe(false) // only left
    expect(channelsCancelOut(run('mono', '-17.9', '-17.9'))).toBe(false)
    expect(channelsCancelOut(run('5.1', '-20', '-31'))).toBe(false) // no pair to turn over
    expect(channelsCancelOut(run('stereo', '-inf', '-inf'))).toBe(false) // silence
    expect(channelsCancelOut([stream('stereo'), out])).toBe(false)
    expect(channelsCancelOut([])).toBe(false)
  })

  it('counts the filters from wherever they start (a piece of a long file is trimmed first)', () => {
    expect(channelsCancelOut([stream('stereo'), level(4, '-inf'), level(2, '-18.4')])).toBe(true)
  })

  it('wants every stretch of a file to say so, silent ones aside', () => {
    const two = (a: [string, string], b: [string, string]) => [
      stream('stereo'), level(0, a[0]), level(2, a[1]), level(0, b[0]), level(2, b[1]),
    ]
    expect(channelsCancelOut(two(['-18', '-inf'], ['-19', '-60']))).toBe(true)
    expect(channelsCancelOut(two(['-inf', '-inf'], ['-19', '-60']))).toBe(true)
    expect(channelsCancelOut(two(['-18', '-inf'], ['-19', '-20']))).toBe(false)
  })
})

describe('runEncode', () => {
  type Listener = (e: { message: string }) => void
  /** An FFmpeg that prints `log` on its first run, and remembers its commands. */
  function fake(log: string[]) {
    const listeners = new Set<Listener>()
    const commands: string[][] = []
    const ffmpeg = {
      on: (_: 'log', fn: Listener) => void listeners.add(fn),
      off: (_: 'log', fn: Listener) => void listeners.delete(fn),
      exec: async (args: string[]) => {
        commands.push(args)
        if (commands.length === 1) for (const message of log) listeners.forEach((fn) => fn({ message }))
        return 0
      },
    }
    return { ffmpeg: ffmpeg as unknown as FFmpeg, commands, listeners }
  }
  const args = (mix?: string) => ['-i', 'in', ...(mix ? ['-af', mix] : []), 'out']

  it('runs the command as it is without mono', async () => {
    const { ffmpeg, commands } = fake([])
    await runEncode(ffmpeg, args, false)
    expect(commands).toEqual([['-i', 'in', 'out']])
  })

  it('mixes once when there is sound left', async () => {
    const { ffmpeg, commands, listeners } = fake(run('stereo', '-19.2', '-20.5'))
    const onAgain = vi.fn()
    await runEncode(ffmpeg, args, true, onAgain)
    expect(onAgain).not.toHaveBeenCalled()
    expect(commands).toEqual([['-v', 'info', '-i', 'in', '-af', MONO_MIX, 'out']])
    expect(listeners.size).toBe(0)
  })

  it('encodes again with the right channel turned over when the mix cancelled out, and says so first', async () => {
    const { ffmpeg, commands } = fake(run('stereo', '-18.4', '-inf'))
    const doneWhenAgain: number[] = []
    await runEncode(ffmpeg, args, true, () => doneWhenAgain.push(commands.length))
    expect(doneWhenAgain).toEqual([1])
    expect(commands).toHaveLength(2)
    expect(commands[1]).toEqual(['-i', 'in', '-af', MONO_MIX_RIGHT_TURNED_OVER, 'out'])
  })
})
