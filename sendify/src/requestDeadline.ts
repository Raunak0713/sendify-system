const requestDeadlineMs = 15_000

export class RequestInterrupted extends Error {
  constructor(readonly kind: "timeout" | "abort") {
    super(kind === "timeout" ? "Request timed out" : "Request was canceled")
  }
}

export async function withRequestDeadline<T>(
  perform: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  if (parent?.aborted) throw new RequestInterrupted("abort")

  const controller = new AbortController()
  const cancel = () => controller.abort(new RequestInterrupted("abort"))
  parent?.addEventListener("abort", cancel, { once: true })
  const timer = setTimeout(() => controller.abort(new RequestInterrupted("timeout")), requestDeadlineMs)
  let onAbort = () => {}
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(controller.signal.reason)
    controller.signal.addEventListener("abort", onAbort, { once: true })
  })
  try {
    // Stop waiting even when a callback does not honor the signal.
    return await Promise.race([interrupted, perform(controller.signal)])
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener("abort", cancel)
    controller.signal.removeEventListener("abort", onAbort)
  }
}
