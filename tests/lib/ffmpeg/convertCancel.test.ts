/**
 * A cancelled conversion goes no further. Cancel stops the engine, which ends
 * most steps with an error, but one that may fail (a pause scan) didn't notice:
 * the whole conversion went on after it, out of sight, and its end broke the
 * run started since ("Conversion failed", Dec 2026).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_METADATA, type AudioFile } from '@/types'

// The engine, with what happens to a command left to the test.
const engine = vi.hoisted(() => ({ commands: [] as string[][], onCommand: (_args: string) => {} }))

vi.mock('@/lib/ffmpeg/client', () => {
  const done = async () => true
  const instance = {
    on() {},
    off() {},
    exec: async (args: string[]) => {
      engine.commands.push(args)
      engine.onCommand(args.join(' '))
      return 0
    },
    readFile: async () => new Uint8Array(1000),
    writeFile: done,
    deleteFile: done,
    createDir: done,
    deleteDir: done,
    mount: done,
    unmount: done,
  }
  return {
    ffmpegLoadingLabel: () => 'Loading converter…',
    getFFmpeg: async () => instance,
    createWorkerFFmpeg: async () => instance,
    releaseWorkerFFmpeg: () => {},
  }
})

import { convertToM4B } from '@/lib/ffmpeg/convert'

const audio = (name: string, more: Partial<AudioFile>): AudioFile => ({
  id: name,
  file: new File([new Uint8Array(1000)], name),
  chapterTitle: name,
  originalChapterTitle: name,
  duration: 60,
  ...more,
})
const LONG = ['lecture.mp3', 'second.mp3'].map((name) => audio(name, { duration: 40 * 60 }))
const AAC = ['one.m4a', 'two.m4a'].map((name) => audio(name, { sourceCodec: 'MPEG-4/AAC', sourceBitrateKbps: 64 }))

const convert = (files: AudioFile[], signal?: AbortSignal) =>
  convertToM4B({ files, metadata: { ...EMPTY_METADATA, title: 'T', author: 'A' }, coverFile: null, bitrate: 64, signal })
const encodes = () => engine.commands.filter((c) => c.includes('aac')).length

describe('a cancelled conversion', () => {
  beforeEach(() => {
    engine.commands = []
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  /** Cancel at the first command, which the engine ends in this error. */
  const cancelAtFirst = () => {
    const cancel = new AbortController()
    engine.onCommand = () => {
      cancel.abort()
      throw new Error('called FFmpeg.terminate()')
    }
    return cancel.signal
  }

  it('does nothing more after the scan of a long file for pauses', async () => {
    await expect(convert(LONG, cancelAtFirst())).rejects.toThrow('cancelled')
    expect(engine.commands).toHaveLength(1)
    expect(engine.commands[0].join(' ')).toContain('silencedetect')
  })

  it("doesn't encode AAC files it was going to join as they are", async () => {
    await expect(convert(AAC, cancelAtFirst())).rejects.toThrow('cancelled')
    expect(encodes()).toBe(0)
  })

  it("isn't one whose pause scan failed: those files stay whole, and it goes on", async () => {
    engine.onCommand = (args) => {
      if (args.includes('silencedetect')) throw new Error('scan failed')
    }
    await expect(convert(LONG)).resolves.toMatchObject({ copied: false })
    expect(encodes()).toBe(2)
  })
})
