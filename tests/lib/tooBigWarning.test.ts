import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import TooBigWarning from '@/components/TooBigWarning'
import { LIKELY_TOO_BIG_BYTES } from '@/lib/audio/bitrate'

const GB = 1024 * 1024 * 1024
const render = (bytes: number, advice?: string) => renderToStaticMarkup(createElement(TooBigWarning, { bytes, advice }))

describe('TooBigWarning', () => {
  it('says nothing for a book of a size that works (2.0 GB came together in Chrome and Safari)', () => {
    expect(render(0)).toBe('')
    expect(render(1.1 * GB)).toBe('')
    expect(render(LIKELY_TOO_BIG_BYTES)).toBe('')
    expect(render(Number.NaN)).toBe('')
  })

  it('warns before a run that a bigger book may fail at the end, with the way out', () => {
    // A 72-hour merge of 2.3 GB failed in Firefox (Dec 2026).
    const html = render(2.3 * GB, 'Merge fewer books into one.')
    expect(html).toContain('At about 2.3 GB')
    expect(html).toContain('books up to about 2 GB')
    expect(html).toContain('may fail at the end. Merge fewer books into one.')
    expect(html).toContain('role="status"')
  })
})
