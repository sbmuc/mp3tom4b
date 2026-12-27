import { describe, expect, it } from 'vitest'
import {
  ENGINE_STACK,
  OUT_OF_MEMORY,
  OUT_OF_MEMORY_WHOLE_BOOK,
  SOURCE_CHANGED,
  SOURCE_CHANGED_ADD_AGAIN,
  TOO_BIG_FOR_BROWSER,
  failureDetails,
  failureReason,
  humanizeFfmpegError,
  noteFailureStep,
  tooBigToHold,
} from '@/lib/ffmpeg/errors'

describe('a finished book too big for the browser to hold', () => {
  // The Dec 2026 failure: 9 parts merged into 72 hours of 2.3 GB in Firefox
  // failed reading the result after 73 s, and the visitor read only the
  // browser's "TypeError: …".
  const GB = 1024 * 1024 * 1024
  const advice = 'Merge fewer books into one.'
  const typeError = 'TypeError: cannot transfer the buffer'

  it('says it is too big when reading out a book above 2 GB fails, whatever the words', () => {
    const err = noteFailureStep(typeError, 'reading_output')
    expect(humanizeFfmpegError(err, { wholeBook: true, tooBig: { bytes: 2.3 * GB, advice } })).toBe(
      'At about 2.3 GB this audiobook is too big for your browser to hold in one piece. Merge fewer books into one.',
    )
    // Out of memory there is the size too.
    const oom = noteFailureStep('RangeError: Array buffer allocation failed', 'reading_output')
    expect(humanizeFfmpegError(oom, { wholeBook: true, tooBig: { bytes: 2.3 * GB, advice } })).toBe(tooBigToHold(2.3 * GB, advice))
    // The count keeps the browser's class and the step.
    expect(failureReason(err)).toBe('other')
    expect(failureDetails(err)).toEqual({ errorClass: 'TypeError', step: 'reading_output' })
  })

  it('leaves other failures, and smaller books, as they were', () => {
    const small = noteFailureStep(typeError, 'reading_output')
    expect(humanizeFfmpegError(small, { wholeBook: true, tooBig: { bytes: 1.9 * GB, advice } })).toBe(typeError)
    const copying = noteFailureStep(typeError, 'copying')
    expect(humanizeFfmpegError(copying, { wholeBook: true, tooBig: { bytes: 2.3 * GB, advice } })).toBe(typeError)
    expect(humanizeFfmpegError(noteFailureStep(typeError, 'reading_output'), { wholeBook: true })).toBe(typeError)
  })
})

describe('humanizeFfmpegError', () => {
  it('explains running out of memory, however the browser reports it', () => {
    expect(humanizeFfmpegError(new RangeError('Array buffer allocation failed'))).toBe(OUT_OF_MEMORY)
    expect(humanizeFfmpegError(new Error('encoding chapter 3/20: RuntimeError: memory access out of bounds'))).toBe(OUT_OF_MEMORY)
    expect(humanizeFfmpegError('Aborted(OOM). Out of memory')).toBe(OUT_OF_MEMORY)
    expect(humanizeFfmpegError(28)).toBe(OUT_OF_MEMORY)
  })

  it("doesn't send a tool that reworks one whole book after a lower bitrate", () => {
    // The Dec 3 compress failure: ffmpeg's ENOMEM at the join, as run.ts reports it.
    const join = noteFailureStep(new Error('ffmpeg ran out of memory (exit code 1)'), 'joining')
    expect(humanizeFfmpegError(join, { wholeBook: true })).toBe(OUT_OF_MEMORY_WHOLE_BOOK)
    expect(humanizeFfmpegError(28, { wholeBook: true })).toBe(OUT_OF_MEMORY_WHOLE_BOOK)
    expect(OUT_OF_MEMORY_WHOLE_BOOK).toMatch(/length/)
    expect(OUT_OF_MEMORY_WHOLE_BOOK).not.toMatch(/pick a lower bitrate|a lower bitrate .* needs less/i)
    // The converter keeps its advice: there the bitrate sets the size of what is held.
    expect(humanizeFfmpegError(join)).toBe(OUT_OF_MEMORY)
    // Only memory gets the other text.
    expect(humanizeFfmpegError(new Error('reading chapter 2/5: file not found'), { wholeBook: true })).toBe(
      'reading chapter 2/5: file not found',
    )
  })

  it('keeps the chapter and step of other failures', () => {
    expect(humanizeFfmpegError(new Error('reading chapter 2/5: file not found'))).toBe('reading chapter 2/5: file not found')
  })

  it('turns an interrupted run into a refresh hint', () => {
    expect(humanizeFfmpegError(new Error('RuntimeError: unreachable'))).toMatch(/interrupted/)
  })
})

describe('failureReason', () => {
  it('sorts failures into anonymous kinds', () => {
    expect(failureReason(new Error('RuntimeError: memory access out of bounds'))).toBe('out_of_memory')
    expect(failureReason(new RangeError('Array buffer allocation failed'))).toBe('out_of_memory')
    expect(failureReason(28)).toBe('out_of_memory')
    expect(failureReason(new Error('Aborted()'))).toBe('interrupted')
    expect(failureReason(1)).toBe('unreadable_input')
    expect(failureReason(new Error('chapter 3/10: Invalid data found when processing input'))).toBe('unreadable_input')
    expect(failureReason(new Error('something else'))).toBe('other')
  })
})

describe('failures from ffmpeg runs', () => {
  it('counts an ffmpeg allocation failure as out of memory and says so', () => {
    const err = new Error('joining chapters: ffmpeg ran out of memory (exit code 1)')
    expect(failureReason(err)).toBe('out_of_memory')
    expect(humanizeFfmpegError(err)).toBe(OUT_OF_MEMORY)
    expect(failureReason(new Error('Aborted(OOM). Build with -sASSERTIONS for more info.'))).toBe('out_of_memory')
  })

  it('tells exit codes, a stopped engine and file-system errors apart', () => {
    expect(failureReason(new Error('encoding chapter 2/5: ffmpeg exited with code 1'))).toBe('ffmpeg_exit')
    expect(failureReason(new Error('ffmpeg is not loaded, call `await ffmpeg.load()` first'))).toBe('engine_stopped')
    expect(failureReason(new Error('called FFmpeg.terminate()'))).toBe('engine_stopped')
    expect(failureReason(new Error('reading encoded output of chapter 1/1: FS error'))).toBe('file_system')
    expect(failureReason(new Error("encoding chapter 1/3: ffmpeg couldn't read the input (exit code 1)"))).toBe('unreadable_input')
  })
})

describe('failureDetails', () => {
  it('sends the exit code and step, never the message', () => {
    expect(failureDetails(new Error('encoding chapter 2/5: ffmpeg exited with code 1'))).toEqual({ exitCode: 1, step: 'encoding' })
    expect(failureDetails(new Error('reading encoded output of chapter 1/1: FS error'))).toEqual({ step: 'reading_output' })
    expect(failureDetails(new Error('joining chapters: ffmpeg ran out of memory (exit code 1)'))).toEqual({ exitCode: 1, step: 'joining_chapters' })
    expect(failureDetails(234)).toEqual({ exitCode: 234 })
    expect(failureDetails(new Error('Something about "My Book - Chapter 1.mp3"'))).toEqual({})
  })

  it("sends the step the other tools noted, without it being in the message", () => {
    const err = new Error('ffmpeg exited with code 1')
    noteFailureStep(err, 'joining')
    expect(failureDetails(err)).toEqual({ exitCode: 1, step: 'joining' })
    expect(err.message).toBe('ffmpeg exited with code 1')
    expect(humanizeFfmpegError(err)).toBe('ffmpeg exited with code 1')
  })

  it("keeps the converter's own step when one is noted too", () => {
    const err = new Error('encoding chapter 2/5: ffmpeg exited with code 1')
    noteFailureStep(err, 'joining')
    expect(failureDetails(err)).toEqual({ exitCode: 1, step: 'encoding' })
  })

  it('leaves a bare number without a step', () => {
    expect(noteFailureStep(28, 'encoding')).toBe(28)
    expect(failureDetails(28)).toEqual({ exitCode: 28 })
  })

  it('gives an error the worker sent as text a step, reading and counting the same', () => {
    // ffmpeg.wasm's worker rejects with e.toString(): text can't carry a step.
    const text = 'RuntimeError: memory access out of bounds'
    const failure = noteFailureStep(text, 'copying')
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(text)
    expect(failureDetails(failure)).toEqual({ errorClass: 'RuntimeError', step: 'copying' })
    expect(failureReason(failure)).toBe(failureReason(text))
    expect(humanizeFfmpegError(failure)).toBe(humanizeFfmpegError(text))
  })

  it('returns an error object as it is', () => {
    const err = new Error('ffmpeg exited with code 1')
    expect(noteFailureStep(err, 'joining')).toBe(err)
  })
})

describe('a Blob the browser can no longer read', () => {
  const chrome = "NotReadableError: Failed to execute 'readAsArrayBuffer' on 'FileReaderSync': The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired."

  it('joining the encoded chapters: the book is too big for the browser', () => {
    // Seen after 56 minutes, joining about 3.8 GB of encoded chapters in Chrome.
    const err = new Error(`joining chapters: ${chrome}`)
    expect(humanizeFfmpegError(err)).toBe(TOO_BIG_FOR_BROWSER)
    expect(failureReason(err)).toBe('browser_storage')
  })

  it('reading a source file: it was moved or deleted', () => {
    const err = new Error(`reading chapter 3/10: ${chrome}`)
    expect(humanizeFfmpegError(err)).toBe(`Reading chapter 3/10: ${SOURCE_CHANGED}`)
    expect(failureReason(err)).toBe('source_moved')
  })

  it("Safari's error for a source file changed mid-encode: add it again", () => {
    // WebKit's text when the file was saved again, touched, moved or deleted
    // after it was added; seen three times for one Safari user in Dec 2026.
    const err = new Error('encoding chapter 1/2: NotFoundError: The object can not be found here.')
    expect(humanizeFfmpegError(err)).toBe(`Encoding chapter 1/2: ${SOURCE_CHANGED}`)
    expect(humanizeFfmpegError(err)).toMatch(/changed, moved or deleted .* Remove it, add it again/)
    expect(failureReason(err)).toBe('source_moved')
    expect(failureDetails(err)).toEqual({ errorClass: 'NotFoundError', step: 'encoding' })
  })

  it('the merger or compressor joining its parts: the book is too big for the browser', () => {
    // These tools note their step instead of naming it in the message.
    const joining = new Error(chrome)
    noteFailureStep(joining, 'joining')
    expect(humanizeFfmpegError(joining)).toBe(TOO_BIG_FOR_BROWSER)
    expect(failureReason(joining)).toBe('browser_storage')

    const reading = new Error(chrome)
    noteFailureStep(reading, 'reading')
    expect(failureReason(reading)).toBe('source_moved')
  })

  it('the same when the worker sends the error as text', () => {
    // How it really arrives: ffmpeg.wasm rejects with the error's text.
    const joining = noteFailureStep(chrome, 'joining')
    expect(humanizeFfmpegError(joining)).toBe(TOO_BIG_FOR_BROWSER)
    expect(failureReason(joining)).toBe('browser_storage')
    expect(failureReason(noteFailureStep(chrome, 'reading'))).toBe('source_moved')
  })

  it('Add chapters says to add the same file again, which keeps its chapters', () => {
    // Its "Remove file" starts over: a visitor with 51 pasted chapter times
    // clicked Create six times instead (Dec 2026, Chrome on Windows).
    const err = noteFailureStep(chrome, 'splitting')
    const text = humanizeFfmpegError(err, { wholeBook: true, sourceChanged: SOURCE_CHANGED_ADD_AGAIN })
    expect(text).toBe(SOURCE_CHANGED_ADD_AGAIN.replace(/^the/, 'The'))
    expect(text).toMatch(/Add the same file again: the chapters and details you set stay/)
    expect(text).not.toMatch(/Remove it/)
    expect(failureReason(err)).toBe('source_moved')
    // Joining its own parts is still the size, not the file.
    const joining = noteFailureStep(chrome, 'joining')
    expect(humanizeFfmpegError(joining, { sourceChanged: SOURCE_CHANGED_ADD_AGAIN })).toBe(TOO_BIG_FOR_BROWSER)
  })

  it('a file that is gone altogether (NotFoundError) is read the same way', () => {
    // Seen splitting a book in Chrome, 6 minutes in; it used to count as "other".
    const gone = 'NotFoundError: A requested file or directory could not be found at the time an operation was processed.'
    const reading = new Error(gone)
    expect(failureReason(reading)).toBe('source_moved')
    expect(humanizeFfmpegError(reading)).toBe(SOURCE_CHANGED.replace(/^the/, 'The'))
    expect(failureDetails(reading)).toEqual({ errorClass: 'NotFoundError' })

    const joining = new Error(`joining chapters: ${gone}`)
    expect(failureReason(joining)).toBe('browser_storage')
    expect(humanizeFfmpegError(joining)).toBe(TOO_BIG_FOR_BROWSER)
  })

  // Firefox 157's own words, from its worker: the error turned into text.
  const firefox = (what: string, code: string, name: string) =>
    `[Exception... "${what}"  nsresult: "${code} (${name})"  location: "JS frame :: blob:https://www.mp3tom4b.com/c158b160-9384-4211-8cfd-a5af14c9f601 :: read :: line 8"  data: no]`
  const shorter = firefox('Failure', '0x80004005', 'NS_ERROR_FAILURE')
  const deleted = firefox('File error: Not found', '0x80520012', 'NS_ERROR_FILE_NOT_FOUND')

  it("Firefox's errors for a file that got shorter, or is gone", () => {
    // Seen twice in the editor (Nov and Dec 2026), counted as "other"; the page
    // showed the text above.
    for (const [text, errorClass] of [[shorter, 'NS_ERROR_FAILURE'], [deleted, 'NS_ERROR_FILE_NOT_FOUND']]) {
      const editing = noteFailureStep(text, 'copying')
      expect(humanizeFfmpegError(editing)).toBe(SOURCE_CHANGED.replace(/^the/, 'The'))
      expect(failureReason(editing)).toBe('source_moved')
      expect(failureDetails(editing)).toEqual({ errorClass, step: 'copying' })

      const converting = new Error(`encoding chapter 3/10: ${text}`)
      expect(humanizeFfmpegError(converting)).toBe(`Encoding chapter 3/10: ${SOURCE_CHANGED}`)
      expect(failureReason(converting)).toBe('source_moved')
      expect(failureDetails(converting)).toEqual({ errorClass, step: 'encoding' })

      // The encoded parts are the browser's own: then it's the size.
      expect(failureReason(noteFailureStep(text, 'joining'))).toBe('browser_storage')
    }
  })

  it("Firefox's error outside a worker, which doesn't name the file", () => {
    const err = new DOMException('The operation was aborted. ', 'AbortError')
    expect(humanizeFfmpegError(err)).toBe(SOURCE_CHANGED.replace(/^the/, 'The'))
    expect(failureReason(err)).toBe('source_moved')
    expect(failureDetails(err)).toEqual({ errorClass: 'AbortError' })
  })

  it("Firefox running out of memory is still that", () => {
    const text = firefox('Out of Memory', '0x8007000e', 'NS_ERROR_OUT_OF_MEMORY')
    expect(humanizeFfmpegError(text)).toBe(OUT_OF_MEMORY)
    expect(failureReason(text)).toBe('out_of_memory')
  })
})

describe('every browser engine, in its own words', () => {
  // As the ffmpeg worker sends them ("<Class>: message"). Chrome's and Safari's
  // measured (V8 in Node, JavaScriptCore with macOS's jsc); Firefox's from
  // SpiderMonkey's ErrorNumbers.msg.
  const outOfMemory = [
    'RuntimeError: memory access out of bounds', // Chrome, Edge, Opera
    'RuntimeError: Out of bounds memory access', // Safari
    'RuntimeError: index out of bounds', // Firefox
    'RangeError: Out of memory', // Safari, huge ArrayBuffer
    'InternalError: out of memory', // Firefox
    'InternalError: allocation size overflow', // Firefox
    'RangeError: invalid array length', // Firefox
    'RangeError: Invalid typed array length: 4294967296', // Chrome
    'RangeError: failed to grow memory', // Firefox
    'RangeError: WebAssembly.Memory(): could not allocate memory', // Chrome
  ]
  it.each(outOfMemory)('%s is out of memory, with the advice', (text) => {
    const err = new Error(`encoding chapter 2/26: ${text}`)
    expect(failureReason(err)).toBe('out_of_memory')
    expect(humanizeFfmpegError(err)).toBe(OUT_OF_MEMORY)
  })

  it.each([
    'RuntimeError: unreachable', // Chrome
    'RuntimeError: Unreachable code should not be executed', // Safari
    'RuntimeError: unreachable executed', // Firefox
    'RuntimeError: Aborted(native code called abort())', // emscripten
  ])('%s is an interrupted run', (text) => {
    expect(failureReason(new Error(`encoding chapter 1/1: ${text}`))).toBe('interrupted')
  })

  it.each(['RangeError: Maximum call stack size exceeded', 'InternalError: too much recursion'])('%s is a stack overflow', (text) => {
    const err = new Error(`encoding chapter 1/3: ${text}`)
    expect(failureReason(err)).toBe('stack_overflow')
    expect(humanizeFfmpegError(err)).toBe(ENGINE_STACK)
  })
})

describe('a file that is mostly undecodable', () => {
  it('says it may be damaged or protected with DRM', () => {
    // M4B to MP3, after 17 minutes: ffmpeg's exit code 69 (run.ts).
    const split = new Error("ffmpeg couldn't decode most of the input (exit code 69)")
    expect(failureReason(split)).toBe('damaged_input')
    expect(humanizeFfmpegError(split)).toMatch(/^Most of this file couldn't be decoded\. It may be damaged, or protected with DRM/)
    // The converter keeps which chapter.
    const convert = new Error("encoding chapter 4/12: ffmpeg couldn't decode most of the input (exit code 69)")
    expect(humanizeFfmpegError(convert)).toMatch(/^Encoding chapter 4\/12: most of this file couldn't be decoded/)
    expect(failureDetails(convert)).toEqual({ exitCode: 69, step: 'encoding' })
  })
})

describe('the error class, from a fixed list', () => {
  it('is sent when the message names one', () => {
    expect(failureDetails(new Error('encoding chapter 1/3: RangeError: Out of memory'))).toEqual({ errorClass: 'RangeError', step: 'encoding' })
    expect(failureDetails('RuntimeError: unreachable')).toEqual({ errorClass: 'RuntimeError' })
    expect(failureDetails(new Error('joining chapters: NotReadableError: Failed to execute'))).toMatchObject({ errorClass: 'NotReadableError', step: 'joining_chapters' })
  })

  it("is the Error's own name when the text names none", () => {
    expect(failureDetails(new TypeError('x is undefined'))).toEqual({ errorClass: 'TypeError' })
  })

  it('never passes on anything else', () => {
    // A chapter called "Secret: the end" must not become a class.
    expect(failureDetails(new Error('encoding chapter 1/3: Secret: the end'))).toEqual({ step: 'encoding' })
    expect(failureDetails('Anna Writer: something broke')).toEqual({})
    expect(failureDetails('[Exception... "x"  nsresult: "0x1 (NS_ERROR_SOMETHING_ELSE)"  location: "y"  data: no]')).toEqual({})
  })
})

describe('a failed engine download', () => {
  it("blames the download, not the user's file", async () => {
    const { EngineLoadError, ENGINE_DOWNLOAD_FAILED, readFailureMessage, failureDetails } = await import('@/lib/ffmpeg/errors')
    const err = new EngineLoadError('Failed to fetch')
    expect(readFailureMessage(err, 'Could not read that file.')).toBe(ENGINE_DOWNLOAD_FAILED)
    expect(readFailureMessage(new Error('moov atom not found'), 'Could not read that file.')).toBe('Could not read that file.')
    expect(failureDetails(err)).toEqual({ errorClass: 'EngineLoadError', engineError: 'network' })
  })

  it('counts how it failed: no answer, an HTTP error, broken off, or no memory for it', async () => {
    const { EngineLoadError, failureDetails, interruptedKind } = await import('@/lib/ffmpeg/errors')
    expect(failureDetails(new EngineLoadError('HTTP 503', 'http_503')).engineError).toBe('http_503')
    expect(interruptedKind(new TypeError('network error'))).toBe('interrupted')
    expect(interruptedKind(new RangeError('Array buffer allocation failed'))).toBe('memory')
    expect(interruptedKind('Out of memory')).toBe('memory')
    expect(failureDetails(new Error('encoding chapter 1/3: x')).engineError).toBeUndefined()
  })
})

describe('a cover that fails to be made', () => {
  it('says so in words, in place of "The source image could not be decoded."', async () => {
    const { COVER_UNUSABLE, humanizeFfmpegError, noteFailureStep, failureDetails } = await import('@/lib/ffmpeg/errors')
    const decode = new DOMException('The source image could not be decoded.', 'InvalidStateError')
    const err = noteFailureStep(decode, 'cover')
    expect(humanizeFfmpegError(err)).toBe(COVER_UNUSABLE)
    expect(humanizeFfmpegError(noteFailureStep(new Error('Canvas toBlob failed'), 'cover'), { wholeBook: true })).toBe(COVER_UNUSABLE)
    expect(failureDetails(err)).toEqual({ errorClass: 'InvalidStateError', step: 'cover' })
  })

  it('leaves other failures at that step, and the same error elsewhere, alone', async () => {
    const { COVER_UNUSABLE, OUT_OF_MEMORY, humanizeFfmpegError, noteFailureStep } = await import('@/lib/ffmpeg/errors')
    expect(humanizeFfmpegError(noteFailureStep(new RangeError('Array buffer allocation failed'), 'cover'))).toBe(OUT_OF_MEMORY)
    expect(humanizeFfmpegError(noteFailureStep('FS error', 'cover'))).not.toBe(COVER_UNUSABLE)
    const elsewhere = new DOMException('The source image could not be decoded.', 'InvalidStateError')
    expect(humanizeFfmpegError(noteFailureStep(elsewhere, 'reading'))).not.toBe(COVER_UNUSABLE)
  })
})
