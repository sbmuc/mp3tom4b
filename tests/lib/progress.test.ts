import { describe, expect, it } from 'vitest'
import { isWorking } from '@/lib/progress'
import type { ConversionStatus } from '@/types'

describe('isWorking', () => {
  it('counts every step between start and finish as working, finalizing too', () => {
    const busy: ConversionStatus[] = ['loading-ffmpeg', 'probing', 'encoding', 'concatenating', 'muxing']
    for (const status of busy) expect(isWorking(status)).toBe(true)
  })

  it('is not working before a run, after it, or after a failure', () => {
    const idle: ConversionStatus[] = ['idle', 'done', 'error']
    for (const status of idle) expect(isWorking(status)).toBe(false)
  })
})
