'use client'

import { getFFmpeg } from './client'
import { mountBlobs, unmount } from './files'
import { oneAtATime } from './serial'

const PROBE_DIR = '/mnt_probe_chapters'

export interface Chapter {
  title: string
  startMs: number
  endMs: number
}

/**
 * The chapters with audio of their own. The heading of a part can start at
 * the same moment as its first chapter: a file for each would give the heading
 * the rest of the book, since a chapter without a length runs to the end.
 */
export function chaptersWithAudio(chapters: Chapter[]): Chapter[] {
  return chapters.filter((ch, i) => chapters[i + 1]?.startMs !== ch.startMs)
}

function unescapeMetadataValue(value: string): string {
  // Inverse of the escaping in chapters.ts (\, =, ;, #, newline are backslash-escaped).
  return value.replace(/\\([\\=;#\n])/g, '$1')
}

/**
 * Parse the `[CHAPTER]` blocks from an ffmetadata dump
 * (`ffmpeg -i in -f ffmetadata out.txt`) into chapter marks in milliseconds.
 * Pure + unit-testable — inverse of buildFFMetadata in chapters.ts.
 */
export function parseChapters(ffmetadata: string): Chapter[] {
  const chapters: Chapter[] = []
  // Split on the [CHAPTER] header; drop everything before the first one.
  const blocks = ffmetadata.split(/^\[CHAPTER\]\s*$/im).slice(1)
  for (const block of blocks) {
    const startM = block.match(/^\s*START\s*=\s*(\d+)/im)
    const endM = block.match(/^\s*END\s*=\s*(\d+)/im)
    if (!startM || !endM) continue

    // TIMEBASE=num/den seconds per tick; default 1/1000 (milliseconds).
    let num = 1
    let den = 1000
    const tbM = block.match(/^\s*TIMEBASE\s*=\s*(\d+)\s*\/\s*(\d+)/im)
    if (tbM) {
      num = Number(tbM[1])
      den = Number(tbM[2])
    }
    const toMs = (ticks: number) => (den > 0 ? Math.round((ticks * num * 1000) / den) : ticks)

    const titleM = block.match(/^\s*title\s*=\s*(.*)$/im)
    chapters.push({
      title: titleM ? unescapeMetadataValue(titleM[1].trim()) : '',
      startMs: toMs(Number(startM[1])),
      endMs: toMs(Number(endM[1])),
    })
  }
  return chapters
}

/**
 * Probe an M4B/M4A for its chapter list. Dumps ffmetadata to a virtual file and
 * parses it. Runs entirely in-browser on the shared ffmpeg singleton.
 */
// Files dropped together are probed at the same moment on the shared instance;
// each needs its own virtual files, or one overwrites the other's.
let probeSeq = 0

export function probeChapters(file: File): Promise<Chapter[]> {
  return oneAtATime(() => probeChaptersNow(file))
}

async function probeChaptersNow(file: File): Promise<Chapter[]> {
  const ffmpeg = await getFFmpeg()
  const id = ++probeSeq
  const inName = `chapsrc_${id}`
  const outName = `chapmeta_${id}.txt`
  try {
    // Mounted, not copied in: only the header is read (see files.ts).
    await mountBlobs(ffmpeg, PROBE_DIR, [{ name: inName, data: file }])
    try {
      await ffmpeg.exec(['-hide_banner', '-i', `${PROBE_DIR}/${inName}`, '-f', 'ffmetadata', outName])
    } catch {
      // ignore — we read whatever metadata file was produced
    }
    let text = ''
    try {
      const data = await ffmpeg.readFile(outName)
      text = data instanceof Uint8Array ? new TextDecoder().decode(data) : String(data)
    } catch {
      // no metadata file produced
    }
    return parseChapters(text)
  } finally {
    await unmount(ffmpeg, PROBE_DIR)
    try {
      await ffmpeg.deleteFile(outName)
    } catch {
      /* ignore */
    }
  }
}
