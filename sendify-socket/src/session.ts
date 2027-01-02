import type { RecipientScope } from "./relay"

const sessionRecheckMs = 30_000
const maxTimerMs = 2_147_483_647

type SessionWatch = {
  scope: RecipientScope
  /** Reads the session again. Null means that it was revoked. */
  resolve: () => Promise<RecipientScope | null>
  /** The session expired, was revoked, or now names another recipient. */
  onEnded: () => void
  /** Authorization couldn't be read. */
  onUnavailable: () => void
}

/** Ends an open connection at its session's expiry, and rechecks the session until then. */
export function watchSession({ scope, resolve, onEnded, onUnavailable }: SessionWatch) {
  let stopped = false
  let recheck: ReturnType<typeof setTimeout> | undefined
  const expiry = setTimeout(() => finish(onEnded), Math.min(maxTimerMs, Math.max(0, scope.expiresAt - Date.now())))
  scheduleRecheck(Date.now())

  function stop() {
    stopped = true
    clearTimeout(expiry)
    clearTimeout(recheck)
  }

  function finish(notify: () => void) {
    stop()
    notify()
  }

  function scheduleRecheck(checkedAt: number) {
    const nextCheck = checkedAt + sessionRecheckMs
    if (nextCheck < scope.expiresAt) recheck = setTimeout(revalidate, Math.max(0, nextCheck - Date.now()))
  }

  async function revalidate() {
    const checkedAt = Date.now()
    try {
      const active = await resolve()
      if (stopped) return
      if (!active || active.projectId !== scope.projectId || active.developerUserId !== scope.developerUserId ||
          active.expiresAt !== scope.expiresAt || scope.expiresAt <= Date.now()) {
        finish(onEnded)
        return
      }
      scheduleRecheck(checkedAt)
    } catch {
      if (!stopped) finish(onUnavailable)
    }
  }

  return stop
}
