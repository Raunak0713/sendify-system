// Convex throws this after its own retries. A mutation that conflicts stores nothing, so it is safe to repeat.
const conflict = /changed while this mutation was being run/

/** Repeats a mutation that lost to concurrent writes, with random and growing pauses that spread the callers out. */
export async function retryConflicts<T>(run: () => Promise<T>, { retries = 6, firstDelayMs = 100 } = {}): Promise<T> {
  for (let retry = 0; ; retry++) {
    try {
      return await run()
    } catch (error) {
      if (retry >= retries || !(error instanceof Error) || !conflict.test(error.message)) throw error
      const longest = firstDelayMs * 2 ** retry
      await new Promise((resolve) => setTimeout(resolve, longest * (0.5 + Math.random() / 2)))
    }
  }
}
