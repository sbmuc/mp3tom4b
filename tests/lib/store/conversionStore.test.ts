import { beforeEach, describe, expect, it } from 'vitest'
import { buildKey, useConversionStore } from '@/lib/store/conversionStore'

const image = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' })
const store = () => useConversionStore.getState()

describe('cover precedence: picked, then dropped, then embedded in the audio', () => {
  beforeEach(() => store().reset())

  it('uses the cover embedded in the audio when there is none yet', () => {
    const embedded = image('embedded.jpg')
    store().applyAutoMetadata({ coverFile: embedded })
    expect(store().coverFile).toBe(embedded)
    expect(store().coverSource).toBe('auto')
  })

  it('keeps an image dropped with the audio over the one embedded in it', () => {
    const dropped = image('cover.jpg')
    store().setCoverFileDrop(dropped)
    store().applyAutoMetadata({ coverFile: image('embedded.jpg') })
    expect(store().coverFile).toBe(dropped)
    expect(store().coverSource).toBe('drop')
  })

  it('keeps a cover picked in the Cover image section', () => {
    const picked = image('picked.jpg')
    store().setCoverFile(picked)
    store().applyAutoMetadata({ coverFile: image('embedded.jpg') })
    expect(store().coverFile).toBe(picked)
    expect(store().coverSource).toBe('user')
  })

  it('lets a later drop replace a cover from the audio', () => {
    store().applyAutoMetadata({ coverFile: image('embedded.jpg') })
    const dropped = image('cover.jpg')
    store().setCoverFileDrop(dropped)
    expect(store().coverFile).toBe(dropped)
    expect(store().coverSource).toBe('drop')
  })
})

describe('keeping the last M4B for a quick update', () => {
  const audio = (name: string) =>
    ({
      id: name,
      file: new File([new Uint8Array([1])], name),
      chapterTitle: name,
      originalChapterTitle: name,
      duration: 10,
    }) as import('@/types').AudioFile
  const build = () => ({ blob: new Blob([new Uint8Array([1])]), key: buildKey(store().files, store().bitrate, store().mono), placed: [], durationMs: 20_000, cover: null })

  beforeEach(() => {
    store().reset()
    store().addFiles([audio('b.mp3'), audio('a.mp3')])
    store().setOutputBlob(new Blob([new Uint8Array([1])]))
    store().setLastBuild(build())
  })

  it('keeps it when a title, a tag or the cover changes', () => {
    store().updateChapterTitle('a.mp3', 'Renamed')
    store().setMetadata({ title: 'New title' })
    store().setCoverFile(image('picked.jpg'))
    expect(store().outputBlob).toBeNull()
    expect(store().lastBuild).not.toBeNull()
    expect(store().lastBuild?.key).toBe(buildKey(store().files, store().bitrate, store().mono))
  })

  it('lets it go when the files, their order, the bitrate or mono change', () => {
    store().setBitrate(96)
    expect(store().lastBuild).toBeNull()
    store().setLastBuild(build())
    store().setOutputBlob(new Blob([new Uint8Array([1])]))
    store().setMono(false) // as it was
    expect(store().lastBuild).not.toBeNull()
    store().setMono(true)
    expect(store().lastBuild).toBeNull()
    expect(store().outputBlob).toBeNull()
    store().setLastBuild(build())
    store().removeFile('b.mp3')
    expect(store().lastBuild).toBeNull()
  })

  it('clears the result when sorting changes the order, and only then', () => {
    // Sorted A→Z already: sorting A→Z again changes nothing.
    store().setSortDirection('asc')
    expect(store().outputBlob).not.toBeNull()
    store().setSortDirection('desc')
    expect(store().outputBlob).toBeNull()
    expect(store().lastBuild).toBeNull()
  })

  it('flags files changed on disk as unreadable, and only those', () => {
    store().markChangedOnDisk(['a.mp3'])
    const byId = Object.fromEntries(store().files.map((f) => [f.id, f]))
    expect(byId['a.mp3']).toMatchObject({ unreadable: true, changedOnDisk: true })
    expect(byId['b.mp3'].unreadable).toBeUndefined()
    // The list keeps its order; nothing else is let go.
    expect(store().files.map((f) => f.id)).toEqual(['a.mp3', 'b.mp3'])
    expect(store().outputBlob).not.toBeNull()
    const before = store().files
    store().markChangedOnDisk([])
    expect(store().files).toBe(before)
  })

  it('keys a build by the files, their order, the bitrate and mono', () => {
    expect(buildKey([{ id: 'a' }, { id: 'b' }], 64, false)).not.toBe(buildKey([{ id: 'b' }, { id: 'a' }], 64, false))
    expect(buildKey([{ id: 'a' }], 64, false)).not.toBe(buildKey([{ id: 'a' }], 96, false))
    expect(buildKey([{ id: 'a' }], 64, false)).not.toBe(buildKey([{ id: 'a' }], 64, true))
  })

  it('starts over in stereo', () => {
    store().setMono(true)
    store().reset()
    expect(store().mono).toBe(false)
  })
})

describe('cancelling a conversion', () => {
  it('tells the run that was started, wherever Cancel was clicked, and no later one', () => {
    // The Convert button used to keep this itself, and is gone once another
    // page is opened: Cancel after coming back ended in "Conversion failed".
    const first = store().startConversion()
    expect(first.aborted).toBe(false)
    store().setProgress({ status: 'encoding', percent: 40, label: 'Encoding files…' })
    store().cancelConversion()
    expect(first.aborted).toBe(true)
    expect(store().progress).toEqual({ status: 'idle', percent: 0, label: '' })

    const second = store().startConversion()
    expect(second.aborted).toBe(false)
    expect(first.aborted).toBe(true)
  })
})

describe('the suggested bitrate', () => {
  beforeEach(() => store().reset())

  it("doesn't count a file that can't be used", () => {
    const audio = (id: string, more: Partial<import('@/types').AudioFile>) =>
      ({ id, file: new File([new Uint8Array([1])], id), chapterTitle: id, originalChapterTitle: id, duration: 10, ...more }) as import('@/types').AudioFile
    store().addFiles([audio('a.mp3', { sourceBitrateKbps: 32 }), audio('b.mp3', { duration: null, unreadable: true, noSound: true })])
    store().applySmartBitrate()
    expect(store().bitrate).toBe(32)
  })
})

describe('an M4B that lacks a change made while it was being made', () => {
  const blob = () => new Blob([new Uint8Array([1])])
  beforeEach(() => store().reset())

  it('remembers the details it was made with until the next M4B', () => {
    store().setMetadata({ title: 'Old title' })
    const before = store().metadata
    store().setMetadata({ title: 'New title' })
    store().setOutputBlob(blob(), before)
    expect(store().outputMadeWith?.title).toBe('Old title')
    store().setOutputBlob(blob())
    expect(store().outputMadeWith).toBeNull()
  })

  it('forgets them when the page starts over', () => {
    store().setOutputBlob(blob(), store().metadata)
    store().reset()
    expect(store().outputMadeWith).toBeNull()
  })
})

describe('several chapter titles at once', () => {
  const audio = (name: string) =>
    ({
      id: name,
      file: new File([new Uint8Array([1])], name),
      chapterTitle: name,
      originalChapterTitle: name,
      duration: 10,
    }) as import('@/types').AudioFile

  beforeEach(() => {
    store().reset()
    store().addFiles([audio('a.mp3'), audio('b.mp3'), audio('c.mp3')])
  })

  it('renames the files named, keeps the rest, and keeps the last M4B for a quick update', () => {
    store().setOutputBlob(new Blob([new Uint8Array([1])]))
    store().setLastBuild({ blob: new Blob([new Uint8Array([1])]), key: buildKey(store().files, store().bitrate, store().mono), placed: [], durationMs: 30_000, cover: null })
    store().setChapterTitles({ 'a.mp3': 'One', 'c.mp3': 'Three' })
    expect(store().files.map((f) => f.chapterTitle)).toEqual(['One', 'b.mp3', 'Three'])
    expect(store().outputBlob).toBeNull()
    expect(store().lastBuild).not.toBeNull()
  })

  it('leaves the result alone when nothing changes', () => {
    const blob = new Blob([new Uint8Array([1])])
    store().setOutputBlob(blob)
    store().setChapterTitles({ 'a.mp3': 'a.mp3' })
    expect(store().outputBlob).toBe(blob)
  })

  it('renames a chapter inside a file, and leaves the file its own title', () => {
    const ownChapters = [{ startMs: 0, title: 'One' }, { startMs: 4000, title: 'Two' }]
    store().addFiles([{ ...audio('d.mp3'), ownChapters }])
    store().setChapterTitles({ 'd.mp3#1': 'Second' })
    const d = store().files.find((f) => f.id === 'd.mp3')
    expect(d?.ownChapters?.map((c) => c.title)).toEqual(['One', 'Second'])
    expect(d?.chapterTitle).toBe('d.mp3')
  })
})

describe('keeping the chapters inside the files', () => {
  beforeEach(() => store().reset())

  it('is on until changed, and a change needs an update of the M4B, not a new one', () => {
    expect(store().chapterMode).toBe('keep')
    const blob = new Blob([new Uint8Array([1])])
    const key = buildKey(store().files, store().bitrate, store().mono)
    store().setOutputBlob(blob)
    store().setLastBuild({ blob, key, placed: [], durationMs: 30_000, cover: null })
    store().setChapterMode('keep') // as it was
    expect(store().outputBlob).toBe(blob)
    store().setChapterMode('perFile')
    expect(store().outputBlob).toBeNull()
    expect(store().lastBuild?.key).toBe(buildKey(store().files, store().bitrate, store().mono))
    store().reset()
    expect(store().chapterMode).toBe('keep')
  })
})

describe('description and series from the tags', () => {
  beforeEach(() => store().reset())

  it('fills them from the first file, but never over what the user typed', () => {
    store().setMetadata({ series: 'Typed series' })
    store().applyAutoMetadata({ description: 'From the tags', series: 'Tagged series', seriesPart: '2' })
    expect(store().metadata).toMatchObject({ description: 'From the tags', series: 'Typed series', seriesPart: '2' })
  })
})
