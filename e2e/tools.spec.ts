/**
 * Smoke tests for every tool in a real browser: drop small files, run the
 * tool, and check the result the way a visitor would (the ready message, and
 * where it matters the chapters in the preview player). They catch what the
 * Node tests can't: bundling of the ffmpeg worker, headers, browser APIs.
 */
import { copyFileSync, readFileSync, unlinkSync } from 'node:fs'
import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { readAacConfig } from '../src/lib/audio/aacConfig'
import { readMp4Chapters } from '../src/lib/audio/mp4Chapters'
import { fixture } from './fixtures'

const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      // Keep test runs out of the site's statistics (Umami and Vercel Analytics).
      await page.route(/\/(stats|_vercel)\//, (route) => route.fulfill({ status: 204, body: '' }))
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text())
      })
      await use(errors)
      expect(errors, 'errors in the browser console').toEqual([])
    },
    { auto: true },
  ],
})

/** The finished M4B itself, from its download button. */
async function downloadedM4b(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: /^Download/ }).click()
  return readFileSync(await (await download).path())
}
/** What its audio is. */
const downloadedAudio = async (page: Page) => readAacConfig(await downloadedM4b(page))
/** Its chapters, and where each starts in ms. */
const downloadedMarks = async (page: Page) =>
  (await readMp4Chapters(new Blob([await downloadedM4b(page)]))).map((c) => ({ title: c.title, startMs: Math.round(c.startSec * 1000) }))

/**
 * After a new encode: each piece comes out up to some 25 ms longer, and the
 * markers move along with the audio.
 */
function expectNear(marks: Array<{ startMs: number }>, startsMs: number[]) {
  expect(marks).toHaveLength(startsMs.length)
  marks.forEach((m, i) => {
    expect(m.startMs - startsMs[i], `chapter ${i + 1}`).toBeGreaterThan(-10)
    expect(m.startMs - startsMs[i], `chapter ${i + 1}`).toBeLessThan(10 + 30 * i)
  })
}

/**
 * Holds the tools' ffmpeg for a while: nothing the page sends to a worker
 * arrives until the test lets it go on, so a run stands still on any machine.
 * `holdEncode` does so from the first encode on.
 */
async function ffmpegOnHold(page: Page) {
  await page.addInitScript(() => {
    const held = { on: false, atEncode: false, messages: [] as Array<() => void> }
    Object.assign(window, { heldFfmpeg: held })
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const command = (args[0] as { data?: { args?: string[] } } | undefined)?.data?.args
      if (held.atEncode && command?.includes('aac')) held.on = true
      const send = () => void Reflect.apply(post, this, args)
      if (held.on) held.messages.push(send)
      else send()
    } as typeof post
  })
  type Held = { heldFfmpeg: { on: boolean; atEncode: boolean; messages: Array<() => void> } }
  return {
    hold: () => page.evaluate(() => void ((window as unknown as Held).heldFfmpeg.on = true)),
    holdEncode: () => page.evaluate(() => void ((window as unknown as Held).heldFfmpeg.atEncode = true)),
    holding: () => page.evaluate(() => (window as unknown as Held).heldFfmpeg.messages.length > 0),
    goOn: () =>
      page.evaluate(() => {
        const { heldFfmpeg } = window as unknown as Held
        heldFfmpeg.on = false
        heldFfmpeg.atEncode = false
        heldFfmpeg.messages.splice(0).forEach((send) => send())
      }),
  }
}

/** Wait for a cancelled run to end: in an error, since its engine is stopped, that only the console gets. */
async function runEnded(consoleErrors: string[]) {
  await expect.poll(() => consoleErrors.length).toBe(1)
  expect(consoleErrors.splice(0)).toEqual([expect.stringMatching(/^mp3tom4b \w+ failed: /)])
}

/**
 * Hold a file over a tool's drop zone and drop it there. Whether the page took
 * care of each; a drop it leaves to the browser opens the file in its place.
 */
const dropOn = (input: Locator, fileName: string) =>
  input.evaluate((el, name) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'], name))
    return ['dragover', 'drop'].map((type) => !el.parentElement!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })))
  }, fileName)

const PAGES = [
  '/', '/about', '/faq', '/privacy', '/compress-m4b', '/edit-m4b-chapters', '/merge-m4b', '/m4b-to-mp3',
  '/add-chapters-to-mp3', '/m4b-player', '/flac-to-m4b', '/wav-to-m4b', '/m4a-to-m4b', '/ogg-to-m4b', '/opus-to-m4b',
  '/librivox-to-m4b', '/m4b-on-iphone', '/m4b-on-android',
]

test('every page loads with its heading', async ({ page }) => {
  for (const path of PAGES) {
    const res = await page.goto(path)
    expect(res?.status(), path).toBe(200)
    await expect(page.locator('h1'), path).toBeVisible()
  }
})

test('the Tools menu lists all seven tools', async ({ page }) => {
  await page.goto('/about')
  await page.getByRole('button', { name: 'Tools' }).click()
  const links = page.locator('header').getByRole('link').filter({ hasNotText: /About|FAQ|GitHub|mp3to/ })
  await expect(links).toHaveCount(7)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Tools' })).toHaveAttribute('aria-expanded', 'false')
})

test.describe('on a narrow phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true })

  test('no page is wider than the screen', async ({ page }) => {
    // The header's menu didn't fit: the GitHub link stuck out, and every page
    // could be pushed sideways, at 360 px too (as wide as many Android phones).
    // Whether the menu fits next to the name depends on the system's font.
    const github = page.locator('header').getByRole('link', { name: 'GitHub repository' })
    for (const [width, paths] of [[320, PAGES], [360, ['/about']]] as const) {
      await page.setViewportSize({ width, height: 640 })
      for (const path of paths) {
        await page.goto(path)
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} at ${width} px`).toBeLessThanOrEqual(width)
        const link = (await github.boundingBox())!
        expect(link.x + link.width, `the menu on ${path} at ${width} px`).toBeLessThanOrEqual(width)
      }
    }
  })
})

test('converter: chapter MP3s and a dropped cover become one chaptered M4B', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/can.t run the converter/)).toHaveCount(0)
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3'), fixture('cover.jpg')])
  // The dropped image wins over the art embedded in the MP3s. Check once the
  // tags are read: the dropped cover shows first, the embedded one would only
  // replace it after that.
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await expect(page.getByText('from audio file')).toHaveCount(0)
  await expect(page.getByText('from drop')).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Where to listen' })).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('2 chapters')).toBeVisible()
})

test('converter: a cover deleted from the disk after it was dropped still goes in', async ({ page }) => {
  // A visitor making book after book lost a run when the cover file changed
  // between dropping it and the end of the conversion: Chrome reads a dropped
  // file from the disk each time, and said "The source image could not be
  // decoded." The cover is now kept in memory from the moment it is dropped.
  const cover = fixture('cover-to-delete.jpg')
  copyFileSync(fixture('cover.jpg'), cover)
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3'), cover])
  await expect(page.getByText('from drop')).toBeVisible()
  unlinkSync(cover)
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('converter: a file deleted from the disk after it was added is marked before converting starts', async ({ page }) => {
  // A visitor whose book was moved added it again without removing the old
  // row, and the run failed on that row after 12 minutes. Each file is now
  // checked when Convert is clicked.
  const doomed = fixture('chapter-to-delete.mp3')
  copyFileSync(fixture('chapter-2.mp3'), doomed)
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), doomed])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  unlinkSync(doomed)
  const convert = page.getByRole('button', { name: 'Convert to M4B' })
  await convert.click()
  await expect(page.getByText('Changed, moved or deleted since you added it — remove it and add it again')).toBeVisible()
  await expect(page.locator('[data-unreadable]')).toHaveCount(1)
  await expect(page.locator('[data-unreadable] [data-remove-file]')).toBeFocused()
  // Nothing started; without that row the rest converts.
  await expect(page.getByText('Your audiobook is ready')).toHaveCount(0)
  await page.locator('[data-unreadable] [data-remove-file]').click()
  await convert.click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('converter: AAC files joined as they are say the M4B keeps their bitrate, before and after', async ({ page }) => {
  // Issue #32: a visitor picked 64 kbps and got 69, and 55 for another book,
  // without being told the files were joined without re-encoding.
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('aac-1.m4a'), fixture('aac-2.m4a')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await expect(page.getByText(/Your files are AAC already, at about \d+ kbps\. When their audio settings match, they're joined as they are/)).toBeVisible()
  // These files have no tags.
  await page.locator('#md-title').fill('AAC Book')
  await page.locator('#md-author').fill('AAC Author')
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByText(/Joined without re-encoding: your files were AAC already, so the M4B keeps their bitrate \(about \d+ kbps\)/)).toBeVisible()
})

test('converter: MP3s are encoded, with no word about keeping their bitrate', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByText(/Your files are AAC already/)).toHaveCount(0)
  await expect(page.getByText(/Joined without re-encoding/)).toHaveCount(0)
})

test('converter: the result opens in the editor', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await page.getByRole('button', { name: 'Edit chapters & tags' }).click()
  await expect(page).toHaveURL(/\/edit-m4b-chapters$/)
  await expect(page.getByLabel('Chapter title')).toHaveCount(2)
  await expect(page.getByLabel('Chapter title').last()).toHaveValue('Chapter 2')
})

test('converter: shared track numbers are left out of the chapter titles', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('numbered-2.mp3'), fixture('numbered-1.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await expect(page.getByLabel('Chapter title').first()).toHaveValue('Opening')
  await expect(page.getByLabel('Chapter title').last()).toHaveValue('Closing')
})

test('converter: a bitrate above what the files hold is explained', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByText('Show advanced options').click()
  await page.getByRole('radio', { name: /^256 kbps/ }).check()
  await expect(page.getByText(/Your audio is 64 kbps, so a higher bitrate makes the M4B bigger, not better/)).toBeVisible()
  await page.getByRole('button', { name: 'Use 64 kbps' }).click()
  await expect(page.getByRole('radio', { name: /^64 kbps/ })).toBeChecked()
  await expect(page.getByText(/Your audio is 64 kbps/)).toHaveCount(0)
})

test('converter: Convert with an unreadable file goes to that file', async ({ page }) => {
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3'), fixture('broken.mp3')])
  await expect(page.getByText('Could not read this file — remove it to convert')).toBeVisible()
  // The button stays clickable while it's aria-disabled (it says what's
  // missing); Playwright would otherwise wait for it to be enabled.
  await page.getByRole('button', { name: 'Convert to M4B' }).click({ force: true })
  const remove = page.getByRole('button', { name: 'Remove Broken' })
  await expect(remove).toBeFocused()
  await expect(remove).toBeInViewport()
})

test('converter: an MP3 without sound is marked when it is added, not at the end of the run', async ({ page }) => {
  // Its header still says how long it should be, so it was let in, and
  // ffmpeg refuses it. The shortest files come last: a visitor's book of 231
  // files stopped after 13 to 24 minutes, three times (Dec 2026).
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3'), fixture('no-sound.mp3')])
  await expect(page.getByText('There is no sound in 1 file: no-sound.mp3. It is marked in the list — remove it to convert.')).toBeVisible()
  const row = page.locator('[data-unreadable]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('No sound in this file — remove it to convert')
  await expect(page.getByText("To enable: remove 1 file that can't be used.")).toBeVisible()
  // Without that row the rest converts.
  await row.locator('[data-remove-file]').click()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('converter: Cancel after a look at another page is a cancel, not a failure', async ({ page, consoleErrors }) => {
  // The conversion goes on while another page is open, but the button that
  // started it is gone: Cancel on the way back said "Conversion failed."
  const ffmpeg = await ffmpegOnHold(page)
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await ffmpeg.holdEncode()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect.poll(ffmpeg.holding).toBe(true)

  await page.getByRole('link', { name: 'FAQ', exact: true }).click()
  await expect(page).toHaveURL(/\/faq$/)
  await page.locator('header').locator('a[href="/"]').first().click()
  await expect(page.getByRole('button', { name: 'Converting…' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()

  await runEnded(consoleErrors)
  const convert = page.getByRole('button', { name: 'Convert to M4B' })
  await expect(convert).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0)
  await expect(page.getByText('Conversion failed.')).toHaveCount(0)

  // Everything is still there, and it converts when asked again.
  await ffmpeg.goOn()
  await convert.click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByText('Conversion failed.')).toHaveCount(0)
})

// It went on after Cancel, once the engine was in: Add chapters' M4B turned up
// after all, and a conversion started since ended in "Conversion failed."
for (const { tool, path, input, files, start, ready } of [
  { tool: 'converter', path: '/', input: 'Choose audio files and a cover image', files: ['chapter-1.mp3', 'chapter-2.mp3'], start: 'Convert to M4B', ready: 'Your audiobook is ready' },
  { tool: 'add chapters', path: '/add-chapters-to-mp3', input: 'Choose an audio file to add chapters to', files: ['book.m4b'], start: 'Create chaptered M4B', ready: 'Your chaptered audiobook is ready' },
]) {
  test(`${tool}: cancelled while the engine downloads, it ends there, and the next run works`, async ({ page, consoleErrors }) => {
    let arrive = () => {}
    const arrived = new Promise<void>((resolve) => (arrive = resolve))
    await page.route('**/ffmpeg-core.wasm', async (route) => {
      await arrived
      await route.continue()
    })
    await page.goto(path)
    await page.getByLabel(input).setInputFiles(files.map(fixture))
    const begin = page.getByRole('button', { name: start })
    await expect(begin).toBeEnabled()
    await begin.click()
    await expect(page.getByText(/^Downloading converter/)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await runEnded(consoleErrors)

    await begin.click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
    arrive()
    await expect(page.getByText(ready).or(page.getByText(/ failed\.$/))).toHaveText(ready)
  })
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('drop zones say tap instead of drop or click', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('Tap to choose audio files and a cover image')).toBeVisible()
    await expect(page.getByText('Drop audio files + cover image, or click to browse')).toBeHidden()
  })
})

test('converter: one long file is offered to Add chapters, with what was typed and the cover', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('long.mp3'), fixture('cover.jpg')])
  await expect(page.getByText('One file becomes one chapter.')).toBeVisible()
  await page.locator('#md-title').fill('Handed Over')
  await page.getByRole('button', { name: 'Add chapters to this file' }).click()
  await expect(page).toHaveURL(/\/add-chapters-to-mp3$/)
  await expect(page.getByText('long.mp3')).toBeVisible()
  await expect(page.locator('#ch-title')).toHaveValue('Handed Over')
  await expect(page.getByText('Using a new cover image.')).toBeVisible()
})

test('compressor: a chaptered M4B gets smaller and keeps its chapters', async ({ page }) => {
  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('book.m4b'))
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Your compressed audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('2 chapters')).toBeVisible()
})

test('compressor: after a failed run, the next one in the same tab works', async ({ page, consoleErrors }) => {
  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('scrambled.m4b'))
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Compression failed.')).toBeVisible()
  // The tool logs the failure on purpose; it has to be the only error, and the right kind.
  expect(consoleErrors.splice(0)).toEqual([expect.stringContaining("FFmpegExitError: ffmpeg couldn't decode most of the input")])
  await expect(page.getByRole('link', { name: 'open an issue on GitHub' })).toBeVisible()

  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('book.m4b'))
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Your compressed audiobook is ready')).toBeVisible()
})

// Seen in the field: a 541 MB file it couldn't read showed as a book without
// chapters, and Compress failed on it at once, four times over.
test('compressor: a file it cannot read is refused when it is dropped', async ({ page }) => {
  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('cut-off.m4b'))
  await expect(page.getByText(/Could not read that file\. It may be incomplete/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Compress M4B' })).toHaveCount(0)

  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('book.m4b'))
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Your compressed audiobook is ready')).toBeVisible()
})

test('M4B to MP3: one MP3 per chapter', async ({ page }) => {
  await page.goto('/m4b-to-mp3')
  await page.getByLabel('Choose an M4B to split into MP3s').setInputFiles(fixture('book.m4b'))
  await page.getByRole('button', { name: 'Split to MP3' }).click()
  await expect(page.getByText('Your 2 MP3 files are ready')).toBeVisible()
})

test('editor: a renamed chapter is saved', async ({ page }) => {
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('book.m4b'))
  await page.getByLabel('Chapter title').first().fill('Opening')
  await page.getByRole('button', { name: 'Save M4B' }).click()
  await expect(page.getByText('Your edited audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('Opening').last()).toBeVisible()
})

// The list shows whole seconds, and saving used to round every marker down to
// them: up to a second too early, also when only a title was changed.
test('editor: chapters keep their exact start, except the one that gets a new time', async ({ page }) => {
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('exact-marks.m4b'))
  const times = page.getByLabel('Chapter start time')
  const save = async () => {
    await page.getByRole('button', { name: 'Save M4B' }).click()
    await expect(page.getByText('Your edited audiobook is ready')).toBeVisible()
    return (await downloadedMarks(page)).map((c) => `${c.startMs} ${c.title}`)
  }
  await expect(times).toHaveCount(6)
  await expect(times.nth(1)).toHaveValue('0:00:05')
  await page.getByLabel('Chapter title').nth(1).fill('Renamed')
  expect(await save()).toEqual(['0 One', '5037 Renamed', '12900 Three', '20200 Four', '20700 Five', '31999 Six'])

  await times.nth(2).fill('0:00:14')
  expect(await save()).toEqual(['0 One', '5037 Renamed', '14000 Three', '20200 Four', '20700 Five', '31999 Six'])

  // A time that another row shows is taken, though that chapter starts 37 ms later.
  await times.nth(2).fill('0:00:05')
  await expect(page.getByText('Another chapter already starts at this time')).toBeVisible()
  await times.nth(2).fill('0:00:12') // as it was shown
  expect(await save()).toEqual(['0 One', '5037 Renamed', '12900 Three', '20200 Four', '20700 Five', '31999 Six'])

  await page.getByRole('button', { name: 'Paste a chapter list' }).click()
  await page.getByRole('textbox', { name: 'Paste a chapter list' }).fill('0:00:00 Start\n0:00:07.250 Next\n0:00:30 Last')
  await page.getByRole('button', { name: 'Replace the chapters' }).click()
  await expect(times).toHaveCount(3)
  expect(await save()).toEqual(['0 Start', '7250 Next', '30000 Last'])
})

test('editor and M4B to MP3: an empty M4B is refused when it is added, not when saving', async ({ page }) => {
  // A visitor pasted 36 chapters into an empty file the editor had taken, and
  // after half an hour saving failed with "ffmpeg couldn't read the input".
  const empty = { name: 'empty.m4b', mimeType: 'audio/mp4', buffer: Buffer.alloc(0) }
  const refused = 'Could not read that file. It may be incomplete (still downloading or copying?), damaged, or not an M4B.'

  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(empty)
  await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save M4B' })).toHaveCount(0)

  await page.goto('/m4b-to-mp3')
  await page.getByLabel('Choose an M4B to split into MP3s').setInputFiles(empty)
  await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Split to MP3' })).toHaveCount(0)
})

test('merge: two books become one with all their chapters', async ({ page }) => {
  await page.goto('/merge-m4b')
  await page.getByLabel('Choose M4B files to merge').setInputFiles([fixture('book.m4b'), fixture('book-2.m4b')])
  const merge = page.getByRole('button', { name: 'Merge into one M4B' })
  await expect(merge).toBeEnabled()
  await merge.click()
  await expect(page.getByText('Your merged audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('4 chapters')).toBeVisible()
})

test('add chapters: silence detection finds the pauses and the M4B is made', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('pauses.mp3'))
  await page.locator('#min-chapter').fill('0.2')
  await page.getByRole('button', { name: 'Detect from silence' }).click()
  await expect(page.getByText(/Found 2 pauses .* made 3 chapters/)).toBeVisible()
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
})

test('add chapters: one scan serves a number of chapters too, and Undo brings the list back', async ({ page }) => {
  // Deleted after the first scan: going through the file again would fail.
  const doomed = fixture('pauses-to-delete.mp3')
  copyFileSync(fixture('pauses.mp3'), doomed)
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(doomed)
  await expect(page.locator('#min-gap')).toHaveValue('1.5') // where a short file starts
  await page.locator('#min-chapter').fill('0.2')
  const detect = page.getByRole('button', { name: 'Detect from silence' })
  const undo = page.getByRole('button', { name: 'Undo' })
  await detect.click()
  await expect(page.getByText(/Found 2 pauses .* made 3 chapters/)).toBeVisible()
  await expect(undo).toHaveCount(0) // there were no chapters to bring back
  unlinkSync(doomed)

  const titles = page.getByRole('region', { name: 'Chapters', exact: true }).getByLabel('Chapter title')
  await titles.nth(1).fill('My own title')
  await page.locator('#chapter-count').fill('2')
  await expect(page.locator('#min-gap')).toBeDisabled()
  await detect.click()
  await expect(page.getByText(/Made 2 chapters at the longest pause \(2\.\d s\)/)).toBeVisible()
  await expect(titles).toHaveCount(2)
  await expect(titles.nth(1)).toHaveValue('Chapter 2')
  await undo.click()
  await expect(titles).toHaveCount(3)
  await expect(titles.nth(1)).toHaveValue('My own title')
  await expect(undo).toHaveCount(0)

  await page.locator('#chapter-count').fill('9')
  await detect.click()
  await expect(page.getByText('Only 2 pauses are long enough and far enough apart, so this makes 3 chapters, not 9.')).toBeVisible()
})

// Issue #17: hear where a found chapter starts before the M4B is made.
test('add chapters: listen where a found chapter starts, before making the M4B', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('pauses.mp3'))
  await page.locator('#min-chapter').fill('0.2')
  await page.getByRole('button', { name: 'Detect from silence' }).click()
  await expect(page.getByText(/made 3 chapters/)).toBeVisible()

  const chapters = page.getByRole('region', { name: 'Chapters', exact: true })
  await expect(chapters.getByLabel('Chapter start time').nth(1)).toHaveValue('0:00:16')
  await expect(chapters.getByText('Length 0:16', { exact: true }).first()).toBeVisible() // the first chapter's

  const audio = page.locator('audio').first()
  await chapters.getByRole('button', { name: 'Listen from just before 0:00:16' }).click()
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(14)
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeLessThan(16)
  expect(await audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(false)
  await expect(chapters.getByText(/Playing at 0:00:1\d/).first()).toBeVisible()

  await chapters.getByRole('button', { name: 'Pause' }).click()
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true)
  await expect(chapters.getByRole('button', { name: 'Listen from just before 0:00:16' })).toBeVisible()
})

test('add chapters: a cue sheet dropped with the file gives the chapters and titles', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page
    .getByLabel('Choose an audio file to add chapters to')
    .setInputFiles([fixture('pauses.mp3'), fixture('pauses.cue')])
  await expect(page.getByText('3 chapters from "pauses.cue".')).toBeVisible()
  await expect(page.getByLabel('Chapter title')).toHaveCount(3)
  await expect(page.getByLabel('Chapter title').nth(1)).toHaveValue('The Middle')
  await expect(page.getByLabel('Chapter start time').nth(2)).toHaveValue('0:00:33')
  // The file has no tags, so the sheet's TITLE and PERFORMER fill them.
  await expect(page.locator('#ch-title')).toHaveValue('Cue Book')
  await expect(page.locator('#ch-author')).toHaveValue('Cue Author')
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('3 chapters')).toBeVisible()
  await expect(page.getByText('The Middle').last()).toBeVisible()
  // In the pauses where the sheet has them, 16.25 and 33.75 s, not up to a second before.
  expectNear(await downloadedMarks(page), [0, 16_253, 33_747])
})

// Seen in the field: an AAC file named .mp3 failed at once, five tries in a row.
test('add chapters: an AAC file named .mp3 gets its chapters too', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page
    .getByLabel('Choose an audio file to add chapters to')
    .setInputFiles([fixture('pauses-aac.mp3'), fixture('pauses.cue')])
  await expect(page.getByText('3 chapters from "pauses.cue".')).toBeVisible()
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('3 chapters')).toBeVisible()
})

test('add chapters: a cover in the file that cannot be read is left out, not failed on', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('bad-cover.mp3'))
  await expect(page.getByText("This file's cover can't be read, so it's left out.")).toBeVisible()
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
})

test('add chapters: an empty file is refused when it is added, not at Create', async ({ page }) => {
  // A visitor pasted 36 chapter times into an empty file before Create said
  // it couldn't tell how long the file was (Dec 2026).
  const refused = 'Could not read that file. It may be incomplete (still downloading or copying?), damaged, or not an audio file.'
  await page.goto('/add-chapters-to-mp3')
  const pick = page.getByLabel('Choose an audio file to add chapters to')
  await pick.setInputFiles({ name: 'empty.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(0) })
  await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create chaptered M4B' })).toHaveCount(0)
  // A file already there stays when the next one can't be read.
  await pick.setInputFiles(fixture('pauses.mp3'))
  await expect(page.getByLabel('Chapter title')).toHaveCount(1)
  await pick.setInputFiles({ name: 'noise.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(20000, 7) })
  await expect(page.getByRole('alert').filter({ hasText: refused })).toBeVisible()
  await expect(page.getByText('pauses.mp3', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create chaptered M4B' })).toBeVisible()
})

test('add chapters: an MP3 without sound is refused, whatever length its header says', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('no-sound.mp3'))
  await expect(page.getByRole('alert').filter({ hasText: 'Could not read that file. It may be incomplete' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create chaptered M4B' })).toHaveCount(0)
})

test('add chapters: a file deleted after it was added is caught at Create, and adding it again keeps the chapters', async ({ page }) => {
  // A visitor with 51 pasted chapter times clicked Create six times on a file
  // that couldn't be read any more: adding it again used to start over.
  const doomed = fixture('pauses-to-delete.mp3')
  copyFileSync(fixture('pauses.mp3'), doomed)
  await page.goto('/add-chapters-to-mp3')
  const pick = page.getByLabel('Choose an audio file to add chapters to')
  await pick.setInputFiles(doomed)
  await page.locator('#min-chapter').fill('0.2')
  await page.getByRole('button', { name: 'Detect from silence' }).click()
  await expect(page.getByLabel('Chapter title')).toHaveCount(3)
  await page.getByLabel('Chapter title').nth(1).fill('Kept Title')
  await page.locator('#ch-title').fill('Kept Book')

  unlinkSync(doomed)
  const create = page.getByRole('button', { name: 'Create chaptered M4B' })
  await create.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Add the same file again: the chapters and details you set stay.' })).toBeVisible()
  await expect(page.getByText('Your chaptered audiobook is ready')).toHaveCount(0)

  // Picked again the way a visitor does: the drop zone empties its file input
  // when it opens the picker, so the same file counts as a new choice.
  copyFileSync(fixture('pauses.mp3'), doomed)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Drop an audio file here, or press Enter to browse' }).click()
  await (await chooser).setFiles(doomed)
  await expect(page.getByText('Added again. The chapters and details you set are kept.')).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Adding chapters failed.' })).toHaveCount(0)
  await expect(page.getByLabel('Chapter title')).toHaveCount(3)
  await expect(page.getByLabel('Chapter title').nth(1)).toHaveValue('Kept Title')
  await expect(page.locator('#ch-title')).toHaveValue('Kept Book')
  await create.click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  unlinkSync(doomed)
})

test('converter: a file with its cue sheet is offered to Add chapters with those chapters', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('pauses.mp3'), fixture('pauses.cue')])
  await expect(page.getByText('This file has a cue sheet with 3 chapters.')).toBeVisible()
  await page.getByRole('button', { name: 'Add chapters to this file' }).click()
  await expect(page).toHaveURL(/\/add-chapters-to-mp3$/)
  await expect(page.getByLabel('Chapter title').last()).toHaveValue('The End')
})

test('player: picks up where you left off', async ({ page }) => {
  await page.goto('/m4b-player')
  await page.getByLabel('Choose an audiobook to play').setInputFiles(fixture('long.mp3'))
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0)).toBeGreaterThan(0)
  await page.evaluate(() => {
    const audio = document.querySelector('audio')!
    audio.currentTime = 300
  })
  await expect(page.getByText(/^5:0\d$/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()

  await page.reload()
  await page.getByLabel('Choose an audiobook to play').setInputFiles(fixture('long.mp3'))
  await expect(page.getByText(/Picked up where you left off, at 5:0\d\./)).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0)).toBeGreaterThanOrEqual(299)
  await page.getByRole('button', { name: 'Start from the beginning' }).click()
  expect(await page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1)).toBeLessThan(1)
})

test('player: plays an M4B and shows its chapters', async ({ page }) => {
  await page.goto('/m4b-player')
  await page.getByLabel('Choose an audiobook to play').setInputFiles(fixture('book.m4b'))
  await expect(page.getByText('2 chapters')).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0)).toBeGreaterThan(0)
})

test("converter: when the engine can't be downloaded it says so, and the retry works", async ({ page, context, consoleErrors }) => {
  await context.route(/ffmpeg-core\.wasm/, (r) => r.abort())
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  // It used to stay on "Downloading converter… 2%" for good.
  await expect(page.getByText("The converter couldn't be downloaded.", { exact: false })).toBeVisible()
  // The blocked download and the tool's own log are the expected errors here.
  expect(consoleErrors.splice(0).filter((e) => !/Failed to load resource|EngineLoadError/.test(e))).toEqual([])

  await context.unroute(/ffmpeg-core\.wasm/)
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('converter: a new title goes onto the M4B without encoding again; a new order needs a new one', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()

  await page.getByLabel('Chapter title').first().fill('Opening')
  await expect(page.getByText(/You changed chapters, tags or the cover/)).toBeVisible()
  await page.getByRole('button', { name: 'Update M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('Opening').last()).toBeVisible()

  // Sorting used to leave the old M4B up for download as if it were current.
  await page.getByRole('button', { name: 'Sort Z to A' }).click()
  await expect(page.getByText('Your audiobook is ready')).toHaveCount(0)
  await expect(page.getByText(/Your settings changed/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Convert to M4B' })).toBeVisible()
})

test('converter: the chapters inside the files go into the M4B, unless one per file is picked', async ({ page }) => {
  // The converter made one chapter per file and dropped these without a word.
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('episode-1.mp3'), fixture('episode-2.m4a'), fixture('low-1.mp3')])
  await expect(page.getByText(/^3 files ·/)).toBeVisible()
  await expect(page.getByText('2 of your 3 files have chapters inside: 6 in total.')).toBeVisible()
  await expect(page.getByLabel("Keep each file's own chapters")).toBeChecked()

  // The rows show what's inside, and open to rename it.
  const list = page.getByRole('region', { name: 'Audio file list' })
  await expect(list.getByText('Welcome · The Interview · Goodbye')).toBeVisible()
  await expect(list.getByLabel('Chapter title')).toHaveCount(1) // low-1.mp3
  await list.getByRole('button', { name: '3 chapters' }).first().click()
  const titles = list.getByRole('list', { name: 'Chapters in episode-1.mp3' }).getByLabel('Chapter title')
  await expect(titles).toHaveCount(3)
  await titles.nth(1).fill('The Long Interview')
  await titles.nth(1).press('Enter')
  await expect(titles.nth(2)).toBeFocused()

  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  const openPreview = () => page.getByText('Preview: listen and check the chapters').click()
  await openPreview()
  await expect(page.getByText('7 chapters')).toBeVisible()
  await expect(page.getByRole('button', { name: /The Long Interview/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Your Letters/ })).toBeVisible()

  // One per file goes onto the same M4B, without a new encode.
  await page.getByLabel('One chapter per file').check()
  await expect(list.getByLabel('Chapter title')).toHaveCount(3)
  await expect(page.getByText(/You changed chapters, tags or the cover/)).toBeVisible()
  await page.getByRole('button', { name: 'Update M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await openPreview()
  await expect(page.getByText('3 chapters')).toBeVisible()

  // And back: they are where they were, the new title too.
  await page.getByLabel("Keep each file's own chapters").check()
  await page.getByRole('button', { name: 'Update M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await openPreview()
  await expect(page.getByText('7 chapters')).toBeVisible()
  await expect(page.getByRole('button', { name: /The Long Interview/ })).toBeVisible()
})

test('converter: the chapter list tools work on the chapters inside one file', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('episode-1.m4a')])
  await expect(page.getByText('This file has 3 chapters inside.')).toBeVisible()
  await page.getByRole('button', { name: 'Copy the list' }).click()
  await expect(page.getByText('Copied 3 chapters, with their start times.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('0:00:00 Welcome\n0:00:04 The Interview\n0:00:08 Goodbye')

  await page.getByRole('button', { name: 'Paste a chapter list' }).click()
  await page.getByRole('textbox', { name: 'Paste a chapter list' }).fill('First\nSecond\nThird')
  await page.getByRole('button', { name: 'Use the titles' }).click()
  await expect(page.getByText('First · Second · Third')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Welcome · The Interview · Goodbye')).toBeVisible()

  // One chapter for the whole file: no list to work on.
  await page.getByLabel('One chapter for the whole file').check()
  await expect(page.getByRole('button', { name: 'Copy the list' })).toHaveCount(0)
  await expect(page.getByLabel('Chapter title')).toHaveValue('Episode 1')
})

test('converter: stereo files become a mono M4B when asked, in a new encode', async ({ page }) => {
  const mono = page.getByRole('checkbox', { name: 'Mono' })
  const files = page.getByLabel('Choose audio files and a cover image')
  await page.goto('/')
  // Nothing to mix in files that are mono already.
  await files.setInputFiles(fixture('chapter-1.mp3'))
  await expect(page.getByText(/^1 file ·/)).toBeVisible()
  await expect(mono).toHaveCount(0)
  await page.locator('[data-remove-file]').click()

  await files.setInputFiles([fixture('stereo-1.mp3'), fixture('stereo-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await expect(mono).not.toBeChecked()
  await expect(
    page.getByText(/mono is the better use of 64 kbps: it keeps high tones up to about 17 kHz, where stereo stops at about 12 kHz/),
  ).toBeVisible()
  await page.locator('#md-title').fill('Stereo Book')
  await page.locator('#md-author').fill('E2E Author')
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  expect(await downloadedAudio(page)).toEqual({ mono: false, sampleRate: 44100 })

  // The M4B that's there is stereo: it can't be updated into a mono one.
  await mono.check()
  await expect(page.getByText('Your audiobook is ready')).toHaveCount(0)
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  expect(await downloadedAudio(page)).toEqual({ mono: true, sampleRate: 44100 })
})

test('compressor and add chapters: a stereo book becomes mono when asked', async ({ page }) => {
  const mono = page.getByRole('checkbox', { name: 'Mono' })
  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('stereo-book.m4b'))
  await mono.check()
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Your compressed audiobook is ready')).toBeVisible()
  expect(await downloadedAudio(page)).toEqual({ mono: true, sampleRate: 44100 })

  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('book.m4b'))
  await expect(page.getByRole('button', { name: 'Compress M4B' })).toBeEnabled()
  await expect(mono).toHaveCount(0) // it is mono already

  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('stereo-book.m4b'))
  await mono.check()
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  expect(await downloadedAudio(page)).toEqual({ mono: true, sampleRate: 44100 })
})

test('converter: AAC, WMA and AIFF files convert too', async ({ page }) => {
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('tone.aac'), fixture('tone.wma'), fixture('tone.aiff')])
  await expect(page.getByText(/^3 files ·/)).toBeVisible()
  // The files have no tags to fill these from.
  await page.locator('#md-title').fill('Formats')
  await page.locator('#md-author').fill('E2E Author')
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('3 chapters')).toBeVisible()
})

test('converter: a DRM book and an M4B are named as such, with links to the M4B tools', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('book.aax'), fixture('book.m4b')])
  await expect(page.getByText(/book\.aax: it's copy-protected \(DRM\)/)).toBeVisible()
  await expect(page.getByText(/book\.m4b: it's already an M4B audiobook/)).toBeVisible()
  await page.getByRole('link', { name: 'Edit chapters', exact: true }).click()
  await expect(page).toHaveURL(/\/edit-m4b-chapters$/)
})

test('converter: 32 kbps MP3s get 32 kbps, not twice the size', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('low-1.mp3'), fixture('low-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await expect(page.getByRole('radio', { name: /^32 kbps/ })).toBeChecked()
  await expect(page.getByText(/Your audio is 32 kbps, so 32 kbps keeps everything in it/)).toBeVisible()
})

test('converter: a chapter that came out much shorter than its file is pointed out', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('damaged.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByText(/One chapter came out shorter than its file: “Damaged” is 0:1\d of 0:30/)).toBeVisible()
})

test('converter: an MP3 without a length header shows its real length and bitrate, and isn’t called damaged', async ({ page }) => {
  // Browsers estimate such a file from its first frames, here silent and
  // small: in Dec 2026 a healthy file showed as far longer, at 32 kbps, and
  // the finished card said it might be damaged.
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('no-length-header.mp3')])
  await expect(page.getByText(/^1 file ·/)).toBeVisible()
  await expect(page.getByText('0:30', { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page.getByText(/Your audio is 32 kbps/)).toHaveCount(0)
  await page.locator('#md-title').fill('Header Book')
  await page.locator('#md-author').fill('Header Author')
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  await expect(page.getByText(/came out shorter than/)).toHaveCount(0)
})

test('compressor: an M4B with MP3 audio inside is compressed', async ({ page }) => {
  await page.goto('/compress-m4b')
  await page.getByLabel('Choose an M4B to compress').setInputFiles(fixture('mp3-inside.m4b'))
  await page.getByRole('button', { name: 'Compress M4B' }).click()
  await expect(page.getByText('Your compressed audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('2 chapters')).toBeVisible()
})

test('add chapters: an M4B starts from the chapters it already has', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('book.m4b'))
  await expect(page.getByText('The 2 chapters this file already has.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Chapter title')).toHaveCount(2)
  await expect(page.getByLabel('Chapter title').nth(1)).toHaveValue('Two')
  await expect(page.getByLabel('Chapter start time').nth(1)).toHaveValue('0:00:20')
})

test('add chapters: the chapters an M4B has keep their exact start', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('exact-marks.m4b'))
  // Two of them start in the same second; one of those used to be left out.
  await expect(page.getByText('The 6 chapters this file already has.', { exact: false })).toBeVisible()
  await expect(page.getByText(/left out/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  expectNear(await downloadedMarks(page), [0, 5037, 12_900, 20_200, 20_700, 31_999])
})

test('editor and M4B to MP3: a part heading that starts with its first chapter', async ({ page }) => {
  // The editor refused to save such a book, and the heading's MP3 had the
  // whole rest of the book in it.
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('parts.m4b'))
  await expect(page.getByLabel('Chapter title')).toHaveCount(4)
  await page.getByLabel('Chapter title').nth(3).fill('Renamed')
  await page.getByRole('button', { name: 'Save M4B' }).click()
  await expect(page.getByText('Your edited audiobook is ready')).toBeVisible()
  expect((await downloadedMarks(page)).map((c) => `${c.startMs} ${c.title}`)).toEqual(['0 Part One', '0 Chapter 1', '20000 Part Two', '20000 Renamed'])

  await page.goto('/m4b-to-mp3')
  await page.getByLabel('Choose an M4B to split into MP3s').setInputFiles(fixture('parts.m4b'))
  await expect(page.getByText(/2 chapters/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Split to MP3' }).click()
  await expect(page.getByText('Your 2 MP3 files are ready')).toBeVisible()
})

test('converter: any year or full date is taken, and a wrong one blocks Convert', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  const year = page.getByLabel(/^Year or date/)
  const problem = page.getByText('Enter a year (1937) or a date (1937-09-21), or leave it empty.')
  await expect(year).toHaveAttribute('placeholder', 'e.g. 1937 or 1937-09-21')
  await year.fill('185')
  await year.blur()
  await expect(problem).toBeVisible()
  await expect(page.getByText(/To enable: fix the year/)).toBeVisible()
  // aria-disabled, but clickable: the click shows what's wrong (see the unreadable-file test).
  await page.getByRole('button', { name: 'Convert to M4B' }).click({ force: true })
  await expect(year).toBeFocused()
  await year.fill('1851-02-30') // no such day
  await expect(problem).toBeVisible()
  await year.fill('1851')
  await expect(problem).toHaveCount(0)
  await year.fill('1851-10-18') // Moby-Dick's release date (issue #21)
  await expect(problem).toHaveCount(0)
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('the homepage says twice that files stay in the browser, and gives an email address', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Your files never leave your browser: nothing is uploaded.')).toBeVisible()
  await expect(page.locator('footer').getByText(/Your files never leave your browser/)).toBeVisible()
  await expect(page.locator('footer').getByRole('link', { name: /@/ })).toHaveAttribute('href', /^mailto:/)
})

test.describe('on a phone, the file list', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('leaves room for the chapter title', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
    await expect(page.getByText(/^2 files ·/)).toBeVisible()
    const box = await page.getByLabel('Chapter title').first().boundingBox()
    // It was about 104 px (some ten characters) before.
    expect(box!.width).toBeGreaterThan(180)
    // The duration moves under the title instead of taking a column.
    const row = page.locator('li', { has: page.getByLabel('Chapter title') }).first()
    await expect(row.locator('p').getByText('0:08')).toBeVisible()
  })
})

// A chapter that fails while the others are still encoding: the error has to
// stay up. The stopped workers' last progress used to put the bar back over it.
test('converter: when one chapter fails mid-encode, the error stays', async ({ page, consoleErrors }) => {
  await page.goto('/')
  await page
    .getByLabel('Choose audio files and a cover image')
    .setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3'), fixture('scrambled.m4a')])
  await expect(page.getByText(/^3 files ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Conversion failed.')).toBeVisible()
  await page.waitForTimeout(3000)
  await expect(page.getByText('Conversion failed.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Convert to M4B' })).toBeEnabled()
  expect(consoleErrors.splice(0)).toEqual([expect.stringContaining("couldn't decode most of the input")])
})

// Seen in the field: the cover from the tags failed the conversion at the
// very end, after the whole encode ("The source image could not be decoded").
test('converter: a cover in the tags that cannot be read is left out, and the book is made', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles(fixture('bad-cover.mp3'))
  await expect(page.getByText(/The cover inside "bad-cover\.mp3" couldn't be read, so it was left out/)).toBeVisible()
  await expect(page.getByText('from audio file')).toHaveCount(0)
  await page.locator('#md-title').fill('Broken Cover Book')
  await page.locator('#md-author').fill('E2E Author')
  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
})

test('converter: the cover zone takes a WebP', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()
  await page.getByLabel('Choose a cover image').setInputFiles(fixture('cover.webp'))
  await expect(page.getByAltText('Cover preview')).toBeVisible()
  await expect(page.getByText('from drop')).toHaveCount(0)
})

test('editor: a pasted chapter list, find & replace, and the series and description are saved', async ({ page }) => {
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('book.m4b'))
  const chapters = page.getByRole('region', { name: 'Chapters', exact: true })
  await expect(chapters.getByLabel('Chapter title')).toHaveCount(2)

  await chapters.getByRole('button', { name: 'Paste a chapter list' }).click()
  await chapters.getByLabel('Paste a chapter list').fill('Chapters:\n0:00 Book - Opening\n0:15 Book - Middle\n0:30 Book - Ending\n')
  await expect(chapters.getByText('3 chapters with a start time (1 line without a time skipped).')).toBeVisible()
  await chapters.getByRole('button', { name: 'Replace the chapters' }).click()
  await expect(chapters.getByLabel('Chapter start time')).toHaveCount(3)
  await expect(chapters.getByLabel('Chapter start time').nth(1)).toHaveValue('0:00:15')
  await expect(chapters.getByLabel('Chapter title').nth(2)).toHaveValue('Book - Ending')

  // A clean-up in one go, undone; then the same by find & replace.
  await chapters.getByRole('button', { name: 'Find & replace in titles' }).click()
  await chapters.getByRole('button', { name: 'Remove “Book -”' }).click()
  await expect(chapters.getByLabel('Chapter title').first()).toHaveValue('Opening')
  await chapters.getByRole('button', { name: 'Undo' }).click()
  await expect(chapters.getByLabel('Chapter title').first()).toHaveValue('Book - Opening')
  await chapters.getByLabel('Find', { exact: true }).fill('book - ')
  await chapters.getByRole('button', { name: 'Replace in 3 titles' }).click()
  await expect(chapters.getByLabel('Chapter title').nth(1)).toHaveValue('Middle')

  await page.getByRole('button', { name: /Series, disc number and description/ }).click()
  await expect(page.locator('#edit-series')).toBeFocused()
  await page.locator('#edit-series').fill('E2E Series')
  await page.locator('#edit-series-part').fill('2')
  await page.locator('#edit-description').fill('Line one.\n\nLine two.')
  await page.getByRole('button', { name: 'Save M4B' }).click()
  await expect(page.getByText('Your edited audiobook is ready')).toBeVisible()

  // Opened again, the saved file has it all.
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download M4B' }).click()
  const saved = readFileSync(await (await download).path())
  await page.getByRole('button', { name: 'Edit another' }).click()
  await page.getByLabel('Choose an M4B to edit').setInputFiles({ name: 'saved.m4b', mimeType: 'audio/mp4', buffer: saved })
  await expect(chapters.getByLabel('Chapter title')).toHaveCount(3)
  await expect(chapters.getByLabel('Chapter title').nth(2)).toHaveValue('Ending')
  await expect(chapters.getByLabel('Chapter start time').nth(2)).toHaveValue('0:00:30')
  await expect(page.locator('#edit-series')).toHaveValue('E2E Series')
  await expect(page.locator('#edit-series-part')).toHaveValue('2')
  await expect(page.locator('#edit-description')).toHaveValue('Line one.\n\nLine two.')
})

test('add chapters: a pasted list gives the chapters, and titles alone rename them', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('pauses.mp3'))
  const chapters = page.getByRole('region', { name: 'Chapters', exact: true })
  await chapters.getByRole('button', { name: 'Paste a chapter list' }).click()
  await chapters.getByLabel('Paste a chapter list').fill('[00:00] Start\n[00:16] Middle\n[00:33] End\n[09:00] Too late')
  await chapters.getByRole('button', { name: 'Replace the chapters' }).click()
  await expect(chapters.getByLabel('Chapter start time')).toHaveCount(3)
  await expect(chapters.getByLabel('Chapter start time').nth(2)).toHaveValue('0:00:33')
  await expect(chapters.getByText(/1 chapter was left out: past the end/)).toBeVisible()

  await chapters.getByRole('button', { name: 'Paste a chapter list' }).click()
  await chapters.getByLabel('Paste a chapter list').fill('One\nTwo')
  await expect(chapters.getByText('2 titles for 3 chapters: the last chapter keeps its title.')).toBeVisible()
  await chapters.getByRole('button', { name: 'Use the titles' }).click()
  await expect(chapters.getByLabel('Chapter title').first()).toHaveValue('One')
  await expect(chapters.getByLabel('Chapter title').last()).toHaveValue('End')

  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  await page.getByText('Preview: listen and check the chapters').click()
  await expect(page.getByText('3 chapters')).toBeVisible()
  await expect(page.getByText('Two').last()).toBeVisible()
})

test('converter: pasted titles, a copied list, and the description from iTunes go into the M4B', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  // iTunes' answer, as it gives one: the description is HTML.
  await page.route(/itunes\.apple\.com\/search/, (route) =>
    route.fulfill({
      json: {
        resultCount: 1,
        results: [{ collectionId: 7, collectionName: 'E2E Book', artistName: 'E2E Author', releaseDate: '2001-01-01T00:00:00Z', description: '<b>Bold</b> start.<br /><br />Second &amp; last.' }],
      },
    }),
  )
  await page.goto('/')
  await page.getByLabel('Choose audio files and a cover image').setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
  await expect(page.getByText(/^2 files ·/)).toBeVisible()

  const list = page.getByRole('region', { name: 'Audio file list' })
  await list.getByRole('button', { name: 'Paste a chapter list' }).click()
  await list.getByLabel('Paste a chapter list').fill('The Beginning\nThe End')
  await list.getByRole('button', { name: 'Use the titles' }).click()
  await expect(list.getByLabel('Chapter title', { exact: true }).last()).toHaveValue('The End')
  await list.getByRole('button', { name: 'Copy the list' }).click()
  await expect(list.getByText('Copied 2 chapters, with their start times.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('0:00:00 The Beginning\n0:00:08 The End')

  await page.getByRole('button', { name: 'Look up online' }).click()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  // Issue #33: the sources have no narrators, and the panel says so.
  await expect(page.getByText("iTunes and Open Library don't list narrators, so the narrator stays as you typed it.")).toBeVisible()
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(page.locator('#md-description')).toHaveValue('Bold start.\n\nSecond & last.')
  await expect(page.locator('label[for="md-description"]').getByText('from iTunes')).toBeVisible()
  await page.locator('#md-series').fill('E2E Series')
  await page.locator('#md-series-part').fill('3')

  await page.getByRole('button', { name: 'Convert to M4B' }).click()
  await expect(page.getByText('Your audiobook is ready')).toBeVisible()
  // The editor reads them back from the M4B's tags.
  await page.getByRole('button', { name: 'Edit chapters & tags' }).click()
  await expect(page).toHaveURL(/\/edit-m4b-chapters$/)
  await expect(page.getByLabel('Chapter title', { exact: true }).first()).toHaveValue('The Beginning')
  await expect(page.locator('#edit-series')).toHaveValue('E2E Series')
  await expect(page.locator('#edit-series-part')).toHaveValue('3')
  await expect(page.locator('#edit-description')).toHaveValue('Bold start.\n\nSecond & last.')
})

// Issue #21: a book tagged in Mp3tag, with a release date and a disc number.
// Saving it in the editor cut the date to a year and dropped the disc number
// and every other tag the editor has no field for.
test('editor: a release date, a disc number and the tags it has no field for are kept', async ({ page }) => {
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('tagged.m4b'))
  await expect(page.locator('#edit-year')).toHaveValue('2024-04-03')
  await expect(page.locator('#edit-disc')).toHaveValue('2') // the details are open: one has a value
  await page.locator('#edit-disc').fill('3/2')
  await expect(page.getByText('Not saved like this: a number like 2, or 2/3 for disc 2 of 3.')).toBeVisible()
  await page.locator('#edit-disc').fill('2/3')
  await page.locator('#edit-title').fill('Tagged Book, Part 2')
  await page.getByRole('button', { name: 'Save M4B' }).click()
  await expect(page.getByText('Your edited audiobook is ready')).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download M4B' }).click()
  const saved = readFileSync(await (await download).path())
  expect(saved.includes(Buffer.from('Kept from Mp3tag'))).toBe(true) // the comment
  expect(saved.includes(Buffer.from('2024 E2E Publisher'))).toBe(true) // the copyright
  await page.getByRole('button', { name: 'Edit another' }).click()
  await page.getByLabel('Choose an M4B to edit').setInputFiles({ name: 'saved.m4b', mimeType: 'audio/mp4', buffer: saved })
  await expect(page.locator('#edit-title')).toHaveValue('Tagged Book, Part 2')
  await expect(page.locator('#edit-year')).toHaveValue('2024-04-03')
  await expect(page.locator('#edit-disc')).toHaveValue('2/3')
})

test('editor: an opened tool panel takes the focus, and a replace that would empty a title says so', async ({ page }) => {
  await page.goto('/edit-m4b-chapters')
  await page.getByLabel('Choose an M4B to edit').setInputFiles(fixture('book.m4b'))
  const chapters = page.getByRole('region', { name: 'Chapters', exact: true })
  await expect(chapters.getByLabel('Chapter title')).toHaveCount(2)
  await chapters.getByRole('button', { name: 'Paste a chapter list' }).click()
  await expect(chapters.getByLabel('Paste a chapter list')).toBeFocused()
  await chapters.getByRole('button', { name: 'Find & replace in titles' }).click()
  const find = chapters.getByLabel('Find', { exact: true })
  await expect(find).toBeFocused()
  // Removing the whole of a title would leave it empty, so it stays; the button says why.
  await find.fill('One')
  await expect(chapters.getByRole('button', { name: 'That would leave the title empty' })).toBeDisabled()
})

test('add chapters: an M4B keeps the tags the form has no field for', async ({ page }) => {
  await page.goto('/add-chapters-to-mp3')
  await page.getByLabel('Choose an audio file to add chapters to').setInputFiles(fixture('tagged.m4b'))
  await expect(page.locator('#ch-year')).toHaveValue('2024-04-03')
  await page.getByRole('button', { name: 'Create chaptered M4B' }).click()
  await expect(page.getByText('Your chaptered audiobook is ready')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download M4B' }).click()
  const made = readFileSync(await (await download).path())
  expect(made.includes(Buffer.from('Kept from Mp3tag'))).toBe(true)
  expect(made.includes(Buffer.from('2024 E2E Publisher'))).toBe(true)
})

// Changed halfway, a run went on with what it had: dropping a second book gave
// the first one's sound under the second one's name, and a title corrected
// after saving renamed the file that still had the old one in it.
test.describe('while a tool works, and after it', () => {
  const title = { change: (page: Page) => page.getByLabel('Title', { exact: true }).fill('Other Title'), undo: (page: Page) => page.getByLabel('Title', { exact: true }).fill('E2E Book') }
  const bitrate = { change: (page: Page) => page.getByRole('radio', { name: /^96 kbps/ }).check(), undo: (page: Page) => page.getByRole('radio', { name: /^64 kbps/ }).check() }
  const TOOLS = [
    { tool: 'add chapters', path: '/add-chapters-to-mp3', input: 'Choose an audio file to add chapters to', start: 'Create chaptered M4B', ready: 'Your chaptered audiobook is ready', name: 'E2E Author - E2E Book.m4b', ...title },
    { tool: 'compressor', path: '/compress-m4b', input: 'Choose an M4B to compress', start: 'Compress M4B', ready: 'Your compressed audiobook is ready', name: 'E2E Author - E2E Book.m4b', ...bitrate },
    { tool: 'editor', path: '/edit-m4b-chapters', input: 'Choose an M4B to edit', start: 'Save M4B', ready: 'Your edited audiobook is ready', name: 'E2E Author - E2E Book.m4b', ...title },
    { tool: 'M4B to MP3', path: '/m4b-to-mp3', input: 'Choose an M4B to split into MP3s', start: 'Split to MP3', ready: 'Your 2 MP3 files are ready', name: 'E2E Book.zip', ...bitrate },
    { tool: 'merger', path: '/merge-m4b', input: 'Choose M4B files to merge', start: 'Merge into one M4B', ready: 'Your merged audiobook is ready', name: 'E2E Author - E2E Book (merged).m4b', ...title },
  ]
  for (const { tool, path, input, start, ready, name, change, undo } of TOOLS) {
    test(`${tool}: its file stays, and a change since the start is pointed out`, async ({ page }) => {
      const ffmpeg = await ffmpegOnHold(page)
      await page.goto(path)
      const files = page.getByLabel(input)
      await files.setInputFiles(tool === 'merger' ? [fixture('book.m4b'), fixture('book-2.m4b')] : fixture('book.m4b'))
      await expect(page.getByRole('button', { name: start })).toBeEnabled()
      await ffmpeg.hold()
      await page.getByRole('button', { name: start }).click()
      await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()

      await expect(files).toBeDisabled()
      await expect(page.getByText('Busy. Files can be added again when this is done.')).toBeVisible()
      await expect(page.getByRole('button', { name: /^Remove (file|book\.m4b)$/ })).toBeDisabled()
      expect(await dropOn(files, 'other.m4b')).toEqual([true, true])
      await expect(page.getByText('other.m4b')).toHaveCount(0)
      await change(page)
      await expect(page.getByText("Your changes since this started won't be in the file.", { exact: false })).toBeVisible()

      await ffmpeg.goOn()
      await expect(page.getByText(ready)).toBeVisible()
      await expect(page.getByText("You've made changes that aren't in this file.", { exact: false })).toBeVisible()
      await expect(page.getByRole('link', { name: /^Download/ })).toHaveAttribute('download', name)
      await expect(files).toBeEnabled()
      await undo(page)
      await expect(page.getByText("You've made changes that aren't in this file.", { exact: false })).toHaveCount(0)
      await expect(page.getByText(ready)).toBeVisible()
    })
  }

  test('converter: the files stay as they are, and Update M4B puts in what was changed', async ({ page }) => {
    const ffmpeg = await ffmpegOnHold(page)
    await page.goto('/')
    const files = page.getByLabel('Choose audio files and a cover image')
    await files.setInputFiles([fixture('chapter-1.mp3'), fixture('chapter-2.mp3')])
    await expect(page.getByText(/^2 files ·/)).toBeVisible()
    await ffmpeg.hold()
    await page.getByRole('button', { name: 'Convert to M4B' }).click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()

    await expect(files).toBeDisabled()
    expect(await dropOn(files, 'other.mp3')).toEqual([true, true])
    await expect(page.getByRole('button', { name: 'Sort Z to A' })).toBeDisabled()
    await expect(page.locator('[data-remove-file]').first()).toBeDisabled()
    await page.locator('#md-title').fill('Other Title')
    await page.getByLabel('Chapter title').first().fill('Opening')
    await expect(page.getByText("Your changes since this started won't be in the file.", { exact: false })).toBeVisible()

    await ffmpeg.goOn()
    await expect(page.getByText('Your audiobook is ready')).toBeVisible()
    await expect(page.getByText("You've made changes that aren't in this file.", { exact: false })).toBeVisible()
    const download = page.getByRole('link', { name: /^Download/ })
    await expect(download).toHaveAttribute('download', 'E2E Author - E2E Book.m4b')
    expect((await downloadedMarks(page)).map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2'])

    await page.getByRole('button', { name: 'Update M4B' }).click()
    await expect(download).toHaveAttribute('download', 'E2E Author - Other Title.m4b')
    await expect(page.getByText("You've made changes that aren't in this file.", { exact: false })).toHaveCount(0)
    expect((await downloadedMarks(page)).map((c) => c.title)).toEqual(['Opening', 'Chapter 2'])
  })
})

test('the Tools menu stays on the page with large text', async ({ page, browserName }) => {
  // On a window just wider than a phone it hung off the left side.
  test.skip(browserName !== 'chromium', 'the text size can only be set in Chromium')
  await page.setViewportSize({ width: 720, height: 800 })
  await page.goto('/about')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } })
  await page.getByRole('button', { name: 'Tools' }).click()
  const panel = (await page.locator('header').getByRole('link', { name: /Merge/ }).boundingBox())!
  expect(panel.x).toBeGreaterThanOrEqual(0)
  expect(panel.x + panel.width).toBeLessThanOrEqual(720)
})
