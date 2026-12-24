'use client'

import { useEffect, useRef, useState } from 'react'
import { formatRemaining, projectRemainingMs, type ProgressPoint } from '@/lib/format/eta'
import type { ConversionProgress } from '@/types'

/**
 * "Time left" for a long-running tool, from the average pace of its long step
 * since that started moving (see projectRemainingMs), refreshed every second
 * so it counts down between progress updates instead of standing still and
 * then jumping.
 *
 * Only a step that sets `fraction` counts. The quick ones around it (loading
 * the engine, reading and cutting up the input, joining) have a percentage for
 * the bar, but their pace says nothing about the long one: counting them, a
 * 27-hour book began at "2 minutes left" and took 10. `remainingMs`, for a
 * step that knows better (jobs played out over the workers), is used instead
 * of the pace and counted down the same way. Returns null until there is
 * enough to go on; callers then render nothing.
 */
export function useEta({ fraction, remainingMs: projectedMs }: Pick<ConversionProgress, 'fraction' | 'remainingMs'>): string | null {
  const active = fraction !== undefined
  const [eta, setEta] = useState<string | null>(null)
  const startRef = useRef<ProgressPoint | null>(null)
  const sampleRef = useRef<ProgressPoint | null>(null)
  const movingRef = useRef(false)
  const projectedRef = useRef<{ ms: number; remainingMs: number } | null>(null)

  useEffect(() => {
    projectedRef.current = active && projectedMs != null ? { ms: Date.now(), remainingMs: projectedMs } : null
  }, [projectedMs, active])

  useEffect(() => {
    if (fraction === undefined) {
      startRef.current = null
      sampleRef.current = null
      movingRef.current = false
      return
    }
    const point = { ms: Date.now(), fraction: Math.max(0, Math.min(1, fraction)) }
    const start = startRef.current
    if (!start) {
      startRef.current = point
      return
    }
    if (point.fraction <= (sampleRef.current ?? start).fraction) return
    // The clock starts at the first movement: starting ffmpeg isn't slow progress.
    if (!movingRef.current) {
      movingRef.current = true
      startRef.current = point
      return
    }
    sampleRef.current = point
  }, [fraction])

  useEffect(() => {
    if (!active) return
    const id = setInterval(() => {
      const now = Date.now()
      const projected = projectedRef.current
      const start = startRef.current
      const sample = sampleRef.current
      const ms = projected
        ? Math.max(0, projected.remainingMs - (now - projected.ms))
        : start && sample
          ? projectRemainingMs(start, sample, now)
          : null
      setEta(ms == null ? null : formatRemaining(ms))
    }, 1000)
    return () => {
      clearInterval(id)
      setEta(null)
    }
  }, [active])

  return eta
}
