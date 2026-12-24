// @vitest-environment node
/**
 * The pieces a long file is cut into for the workers (Add chapters and the
 * compressor), in the real ffmpeg-core: together they must be exactly the sound
 * of the file. On noise, so any sample that is missing, double or decoded wrong
 * shows. Cut without a run-up, an MP3's pieces lost up to half a second.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ffmpeg/client', async () => (await import('./nodeFFmpeg')).clientMock)

import type { FFmpeg } from '@ffmpeg/ffmpeg'
import { buildTimedConcatList } from '@/lib/ffmpeg/concatPlan'
import { mountBlobs } from '@/lib/ffmpeg/files'
import { buildPieceEncodeArgs, splitForEncoding } from '@/lib/ffmpeg/segments'
import { NodeFFmpeg } from './nodeFFmpeg'

const SEC = 24
// The third is 1.1 s after the second, the last 1.05 s before the end.
const BOUNDARIES_MS = [0, 5013, 6113, 14_500, 22_950]

const mono = ['-ac', '1']
const stereo = ['-ac', '2']
const KINDS: Array<[name: string, ext: string, rate: number, args: string[]]> = [
  ['MP3, 128 kbps', 'mp3', 44100, [...stereo, '-c:a', 'libmp3lame', '-b:a', '128k']],
  ['MP3, 32 kbps', 'mp3', 44100, [...mono, '-c:a', 'libmp3lame', '-b:a', '32k']],
  ['MP3, variable bitrate at 22 kHz', 'mp3', 22050, [...mono, '-c:a', 'libmp3lame', '-q:a', '7']],
  ['MP3, 8 kHz', 'mp3', 8000, [...mono, '-c:a', 'libmp3lame', '-b:a', '8k']],
  ['MP2', 'mp2', 44100, [...stereo, '-c:a', 'mp2', '-b:a', '128k']],
  // Without PNS: that fills in noise from a random generator, different every time.
  ['AAC in M4A', 'm4a', 44100, [...stereo, '-c:a', 'aac', '-aac_pns', '0', '-b:a', '96k']],
  ['AAC', 'aac', 44100, [...stereo, '-c:a', 'aac', '-aac_pns', '0', '-b:a', '96k']],
  ['ALAC', 'm4a', 44100, [...stereo, '-c:a', 'alac']],
  ['MP3 in MP4', 'mp4', 44100, [...mono, '-c:a', 'libmp3lame', '-b:a', '64k']],
  ['FLAC', 'flac', 44100, [...stereo, '-c:a', 'flac']],
  ['FLAC, 8 kHz (frames of half a second)', 'flac', 8000, [...mono, '-c:a', 'flac', '-frame_size', '4096']],
  ['WAV', 'wav', 44100, [...stereo, '-c:a', 'pcm_s16le']],
  ['WAV, A-law at 8 kHz', 'wav', 8000, [...mono, '-c:a', 'pcm_alaw']],
  ['WAV, ADPCM', 'wav', 22050, [...mono, '-c:a', 'adpcm_ima_wav']],
  ['AIFF, 24-bit', 'aiff', 44100, [...stereo, '-c:a', 'pcm_s24be']],
  ['AIFF, floating point (does not go into Matroska)', 'aifc', 44100, [...stereo, '-c:a', 'pcm_f32be', '-f', 'aiff']],
  ['OGG Vorbis', 'ogg', 44100, [...stereo, '-c:a', 'libvorbis', '-b:a', '96k']],
  ['Opus', 'opus', 48000, [...mono, '-c:a', 'libopus', '-b:a', '32k', '-compression_level', '0']],
  ['Opus in WebM', 'webm', 48000, [...mono, '-c:a', 'libopus', '-b:a', '32k', '-compression_level', '0']],
  ['WMA', 'wma', 44100, [...stereo, '-c:a', 'wmav2', '-b:a', '96k']],
]

/** Decode with these arguments: one channel, 16 bits. */
async function pcm(ff: NodeFFmpeg, args: string[]): Promise<{ samples: Int16Array; rate: number }> {
  const { ret, log } = await ff.run(['-hide_banner', ...args, '-ac', '1', '-f', 's16le', '-c:a', 'pcm_s16le', 'out.pcm'])
  expect(ret).toBe(0)
  const raw = await ff.readFile('out.pcm')
  const samples = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  return { samples, rate: Number(/(\d+) Hz/.exec(log.join('\n'))?.[1]) }
}

/** How far `part` is from the same stretch of `whole` starting at `at`: the most two samples differ. */
function worst(part: Int16Array, whole: Int16Array, at: number, from: number, to: number): number {
  let most = 0
  for (let i = from; i < to; i++) most = Math.max(most, Math.abs(part[i] - (whole[at + i] ?? 0)))
  return most
}

describe('the pieces of a long file', () => {
  it.concurrent.each(KINDS)('are exactly its sound: %s', async (_name, ext, rate, args) => {
    const ff = await NodeFFmpeg.create()
    const source = `source.${ext}`
    const made = await ff.run(['-f', 'lavfi', '-i', `anoisesrc=c=pink:a=0.3:r=${rate}:d=${SEC}:seed=7`, ...args, source])
    expect(made.ret).toBe(0)
    const whole = await pcm(ff, ['-i', source])

    const { pieces, ext: pieceExt } = await splitForEncoding(ff as unknown as FFmpeg, { input: source, ext, boundariesMs: BOUNDARIES_MS })
    expect(pieces).toHaveLength(BOUNDARIES_MS.length)

    let end = 0
    let leadIn = 0
    for (const [i, piece] of pieces.entries()) {
      // As the workers do, but decoded only.
      const files = piece.files.map((f, k) => ({ name: `${k}.${pieceExt}`, data: f.data, durationSec: (f.endMs - f.startMs) / 1000 }))
      await mountBlobs(ff as unknown as FFmpeg, '/piece', [...files, { name: 'list.txt', data: new Blob([buildTimedConcatList(files)]) }])
      const lengthMs = i < pieces.length - 1 ? piece.lengthMs : null
      const encode = buildPieceEncodeArgs({ list: '/piece/list.txt', output: '', bitrate: 64, runUpMs: piece.runUpMs, lengthMs })
      const part = (await pcm(ff, encode.slice(0, encode.indexOf('-c:a')))).samples

      // A cut comes at the first frame after the time asked for.
      expect(piece.startMs - BOUNDARIES_MS[i]).toBeGreaterThanOrEqual(-1)
      expect(piece.startMs - BOUNDARIES_MS[i]).toBeLessThan(rate === 8000 ? 620 : 380)
      if (i === 0) {
        // It can begin with the encoder's own lead-in, which the file itself says to skip.
        const found = [0, 1024, 1105].find((n) => worst(part, whole.samples, -n, n + 2000, 6000) < 200)
        expect(found, 'the first piece is the start of the file').toBeDefined()
        leadIn = found!
        end = -leadIn
      } else {
        // Each next piece goes on where the one before it stopped, right from its first sample.
        expect(worst(part, whole.samples, end, 0, Math.min(part.length, whole.rate)), `piece ${i + 1}, from its first sample`).toBeLessThan(200)
        // The split counts the lead-in; WMA and Opus start a few frames late or early all by themselves.
        expect(Math.abs(((end + leadIn) / whole.rate) * 1000 - piece.startMs), `piece ${i + 1} starts where the split says`).toBeLessThan(ext === 'wma' ? 100 : 10)
      }
      end += part.length
    }
    expect(Math.abs(end - whole.samples.length) / whole.rate, 'and the last ends where the file does').toBeLessThan(0.1)
  })
})
