/** Counts admitted work so that shutdown can wait for it, up to a deadline. */
export function createActiveWork() {
  let active = 0
  const waiting = new Set<() => void>()

  return {
    started() {
      active++
    },
    finished() {
      active--
      if (active === 0) for (const resolve of waiting) resolve()
    },
    /** Resolves when nothing is active, or after the deadline. */
    async idle(deadlineMs: number) {
      if (active === 0) return
      let deadline: ReturnType<typeof setTimeout> | undefined
      let done: (() => void) | undefined
      await new Promise<void>((resolve) => {
        done = resolve
        waiting.add(resolve)
        deadline = setTimeout(resolve, deadlineMs)
      })
      clearTimeout(deadline)
      if (done) waiting.delete(done)
    },
  }
}
