import { describe, expect, it } from 'vitest'
import { MAX_TOTAL_BYTES, audioFormatOf, extensionOf, isAudioFile, isDrmFile, unreadableNow, validateFiles } from '@/lib/audio/validate'

function makeFile(name: string, type: string): File {
  return new File([new Uint8Array(0)], name, { type })
}

describe('isAudioFile', () => {
  it('accepts files with known audio MIME types', () => {
    expect(isAudioFile(makeFile('a.mp3', 'audio/mpeg'))).toBe(true)
    expect(isAudioFile(makeFile('a.m4a', 'audio/mp4'))).toBe(true)
    expect(isAudioFile(makeFile('a.m4a', 'audio/x-m4a'))).toBe(true)
    expect(isAudioFile(makeFile('a.wav', 'audio/wav'))).toBe(true)
    expect(isAudioFile(makeFile('a.wav', 'audio/x-wav'))).toBe(true)
    expect(isAudioFile(makeFile('a.flac', 'audio/flac'))).toBe(true)
    expect(isAudioFile(makeFile('a.flac', 'audio/x-flac'))).toBe(true)
    expect(isAudioFile(makeFile('a.ogg', 'audio/ogg'))).toBe(true)
    expect(isAudioFile(makeFile('a.opus', 'audio/opus'))).toBe(true)
  })

  it('falls back to extension when MIME is empty or unknown', () => {
    expect(isAudioFile(makeFile('song.mp3', ''))).toBe(true)
    expect(isAudioFile(makeFile('song.flac', 'application/octet-stream'))).toBe(true)
    expect(isAudioFile(makeFile('song.OPUS', ''))).toBe(true)
  })

  it('rejects non-audio MIME types with non-audio extensions', () => {
    expect(isAudioFile(makeFile('doc.pdf', 'application/pdf'))).toBe(false)
    expect(isAudioFile(makeFile('book.m4b', ''))).toBe(false)
    expect(isAudioFile(makeFile('audible.aax', ''))).toBe(false)
    expect(isAudioFile(makeFile('img.png', 'image/png'))).toBe(false)
  })

  it('rejects extensionless unknown files', () => {
    expect(isAudioFile(makeFile('README', ''))).toBe(false)
  })
})

describe('validateFiles', () => {
  it('partitions files into valid and rejected', () => {
    const files = [
      makeFile('a.mp3', 'audio/mpeg'),
      makeFile('b.txt', 'text/plain'),
      makeFile('c.flac', 'audio/flac'),
      makeFile('d.mov', 'video/quicktime'),
    ]
    const { valid, rejected } = validateFiles(files)
    expect(valid.map((f) => f.name)).toEqual(['a.mp3', 'c.flac'])
    expect(rejected.map((f) => f.name)).toEqual(['b.txt', 'd.mov'])
  })

  it('returns empty arrays for empty input', () => {
    const { valid, rejected } = validateFiles([])
    expect(valid).toEqual([])
    expect(rejected).toEqual([])
  })
})

describe('MAX_TOTAL_BYTES', () => {
  it('equals 1.5 GiB', () => {
    expect(MAX_TOTAL_BYTES).toBe(1.5 * 1024 * 1024 * 1024)
  })
})

describe('the formats the engine decodes', () => {
  it('takes AAC, AIFF, WMA, the audio of an MP4, Ogg, WebM, Matroska and MP2 files', () => {
    for (const name of ['a.aac', 'a.aif', 'a.AIFF', 'a.wma', 'lecture.mp4', 'a.oga', 'a.webm', 'a.mka', 'a.mp2']) {
      expect(isAudioFile(makeFile(name, '')), name).toBe(true)
    }
    expect(isAudioFile(makeFile('x.bin', 'audio/x-ms-wma'))).toBe(true)
  })

  it('names copy-protected books apart', () => {
    expect(isDrmFile('Book.aax')).toBe(true)
    expect(isDrmFile('Book.AA')).toBe(true)
    expect(isDrmFile('song.m4p')).toBe(true)
    expect(isDrmFile('book.m4b')).toBe(false)
    expect(isDrmFile('song.mp3')).toBe(false)
  })

  it('reads the extension in lower case, empty without one', () => {
    expect(extensionOf('Chapter 1.MP3')).toBe('.mp3')
    expect(extensionOf('README')).toBe('')
  })
})

describe('unreadableNow', () => {
  // How a browser answers a read of a file changed, moved or deleted since it was picked.
  const gone = (name: string, error: string) => {
    const file = new File([new Uint8Array([1, 2, 3])], name)
    file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', error)) }) as unknown as Blob
    return file
  }

  it('gives the ids of the files that can no longer be read, in list order', async () => {
    const files = [
      { id: 'a', file: new File([new Uint8Array([1])], 'a.mp3') },
      { id: 'b', file: gone('b.mp3', 'NotFoundError') },
      { id: 'c', file: new File([new Uint8Array([1])], 'c.mp3') },
      { id: 'd', file: gone('d.mp3', 'NotReadableError') },
    ]
    expect(await unreadableNow(files)).toEqual(['b', 'd'])
  })

  it('notices a file that got shorter, which Firefox reads without an error', async () => {
    // Firefox 157: a slice past the new end has fewer bytes than asked, or none.
    const shorter = (name: string, was: number, now: number) => {
      const file = new File([new Uint8Array(was)], name)
      const left = new Blob([new Uint8Array(now)])
      file.slice = (from?: number, to?: number) => left.slice(from, to)
      return file
    }
    const files = [
      { id: 'cut', file: shorter('a.mp3', 200_000, 1000) },
      { id: 'one byte', file: shorter('b.mp3', 200_000, 199_999) },
      { id: 'emptied', file: shorter('c.mp3', 200_000, 0) },
      { id: 'same', file: new File([new Uint8Array(200_000)], 'd.mp3') },
      { id: 'was empty', file: new File([], 'e.mp3') },
    ]
    expect(await unreadableNow(files)).toEqual(['cut', 'one byte', 'emptied'])
  })

  it('reads just one byte of each', async () => {
    const asked: [number | undefined, number | undefined][] = []
    const file = new File([new Uint8Array(1000)], 'big.mp3')
    const slice = file.slice.bind(file)
    file.slice = (start?: number, end?: number) => (asked.push([start, end]), slice(start, end))
    expect(await unreadableNow([{ id: 'x', file }])).toEqual([])
    expect(asked).toEqual([[999, 1000]])
  })
})

describe('audioFormatOf', () => {
  it('gives the extension of a file the tools take, in lower case', () => {
    expect(audioFormatOf('Chapter 1.MP3')).toBe('mp3')
    expect(audioFormatOf('book.m4b')).toBe('m4b')
    expect(audioFormatOf('lecture.webm')).toBe('webm')
  })

  it('gives "other" for anything else, so nothing more of the name gets through', () => {
    expect(audioFormatOf('My Secret Book.part1.rar')).toBe('other')
    expect(audioFormatOf('README')).toBe('other')
    expect(audioFormatOf('name.with.dots')).toBe('other')
  })
})
