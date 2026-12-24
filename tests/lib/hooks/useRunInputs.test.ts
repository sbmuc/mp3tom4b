import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inputsChanged, useRunInputs } from '@/lib/hooks/useRunInputs'

describe('inputsChanged', () => {
  it('compares item by item', () => {
    const file = new File([], 'cover.jpg')
    expect(inputsChanged(['Title', 64, file, null], ['Title', 64, file, null])).toBe(false)
    expect(inputsChanged(['Title', 64, file, null], ['Title', 96, file, null])).toBe(true)
    // Another file with the same name is another cover.
    expect(inputsChanged([file], [new File([], 'cover.jpg')])).toBe(true)
    expect(inputsChanged([], ['Title'])).toBe(true)
  })
})

describe('useRunInputs', () => {
  let root: Root
  let tool: ReturnType<typeof useRunInputs>
  /** The tool as it is with this title in its form: the file is named after it. */
  const Tool = ({ title }: { title: string }) => {
    const run = useRunInputs(`${title}.m4b`, [title])
    tool = run
    return `${run.madeName} ${run.changed ? 'changed' : 'same'}`
  }
  const show = (title: string) => act(() => root.render(createElement(Tool, { title })))
  const page = () => document.body.textContent

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.body.innerHTML = '<div></div>'
    root = createRoot(document.body.firstElementChild!)
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  })

  it('follows the form until the tool is started', () => {
    show('First')
    expect(page()).toBe('First.m4b same')
    show('Second')
    expect(page()).toBe('Second.m4b same')
  })

  it('keeps the name the file was made with, and tells when the form says something else', () => {
    show('Old title')
    act(() => tool.startRun())
    expect(page()).toBe('Old title.m4b same')
    show('New title')
    expect(page()).toBe('Old title.m4b changed')
    // Typed back as it was: nothing is missing from the file.
    show('Old title')
    expect(page()).toBe('Old title.m4b same')
  })

  it('starts over with the next run', () => {
    show('Old title')
    act(() => tool.startRun())
    show('New title')
    act(() => tool.startRun())
    expect(page()).toBe('New title.m4b same')
  })
})
