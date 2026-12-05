import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import TooLongWarning from '@/components/TooLongWarning'
import { LIKELY_TOO_LONG_SEC } from '@/lib/audio/bitrate'

const render = (durationSec: number, advice?: string) =>
  renderToStaticMarkup(createElement(TooLongWarning, { durationSec, advice }))

describe('TooLongWarning', () => {
  it('says nothing for a book of a length that works (52, 78 and 91 hours were compressed)', () => {
    expect(render(0)).toBe('')
    expect(render(26 * 3600)).toBe('')
    expect(render(78 * 3600)).toBe('')
    expect(render(LIKELY_TOO_LONG_SEC)).toBe('')
    expect(render(Number.NaN)).toBe('')
  })

  it('warns before a run that a longer book may stop, whatever the bitrate', () => {
    const html = render(104 * 3600)
    expect(html).toContain('At 104 hours')
    expect(html).toContain('about 90 hours')
    expect(html).toContain('whatever the bitrate')
    expect(html).toContain('role="status"')
  })

  it("adds the tool's own way out when it has one", () => {
    expect(render(104 * 3600, 'Convert the book in two parts.')).toContain(
      'whatever the bitrate. Convert the book in two parts.',
    )
  })
})
