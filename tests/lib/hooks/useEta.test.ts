import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEta } from '@/lib/hooks/useEta'
import type { ConversionProgress } from '@/types'

type Step = Pick<ConversionProgress, 'fraction' | 'remainingMs'>

const TimeLeft = ({ step }: { step: Step }) => useEta(step)

describe('useEta', () => {
  let root: Root
  /** The tool reports how far it is, and `sec` seconds go by. */
  const report = (step: Step, sec: number) => {
    act(() => root.render(createElement(TimeLeft, { step })))
    act(() => void vi.advanceTimersByTime(sec * 1000))
  }
  /** The time left on the page in seconds, null when it says nothing. */
  const said = () => {
    const m = /^~(?:(\d+)m )?(\d+)s remaining$/.exec(document.body.textContent ?? '')
    return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.body.innerHTML = '<div></div>'
    root = createRoot(document.body.firstElementChild!)
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('projects the long step only, not the quick ones before it', () => {
    // Loading, reading and cutting up the book: 15 seconds, then ten minutes of encoding.
    for (let i = 0; i < 3; i++) report({}, 5)
    expect(said()).toBeNull()
    for (let sec = 0; sec <= 540; sec++) {
      report({ fraction: sec / 600 }, 1)
      if (sec >= 12) expect(Math.abs(said()! - (599 - sec)), `after ${sec} s`).toBeLessThan(10)
    }
    // Joining the book: that takes a few seconds, and there is nothing to project it from.
    report({}, 1)
    expect(said()).toBeNull()
  })

  it("uses the step's own estimate when it has one, and counts it down between reports", () => {
    report({ fraction: 0.1, remainingMs: 400_000 }, 1)
    expect(said()).toBe(399)
    act(() => void vi.advanceTimersByTime(20_000))
    expect(said()).toBe(379)
    report({ fraction: 0.2, remainingMs: 350_000 }, 1)
    expect(said()).toBe(349)
  })

  it("doesn't start again when the step falls back a little", () => {
    for (let sec = 0; sec <= 100; sec++) report({ fraction: sec / 200 }, 1)
    report({ fraction: 0.49 }, 1)
    expect(said()).toBeGreaterThan(90)
    expect(said()).toBeLessThan(102)
  })
})
