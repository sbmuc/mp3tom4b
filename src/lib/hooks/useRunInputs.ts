'use client'

import { useState } from 'react'

/** Whether anything a run was started with has another value now. */
export function inputsChanged(then: readonly unknown[], now: readonly unknown[]): boolean {
  return then.length !== now.length || then.some((value, i) => !Object.is(value, now[i]))
}

/**
 * A tool's form stays open while it works and after it is done, so it can say
 * something else than the file that comes out. The finished file used to take
 * its name from the form as it was at that moment: with the title corrected
 * after saving, the old book was offered under the new title. This keeps the
 * name the file was made with, and tells when something that goes into it has
 * changed since, so the page can say so.
 *
 * `inputs` is everything that goes into the file, always in the same order,
 * as values that compare with Object.is (lists and objects as JSON).
 */
export function useRunInputs(name: string, inputs: readonly unknown[]) {
  const [run, setRun] = useState<{ name: string; inputs: readonly unknown[] } | null>(null)
  return {
    /** Call it as a run starts. */
    startRun: () => setRun({ name, inputs }),
    /** What the last run was started with. */
    startedWith: run?.inputs ?? null,
    /** The name of the file that run makes. */
    madeName: run?.name ?? name,
    changed: run !== null && inputsChanged(run.inputs, inputs),
  }
}
