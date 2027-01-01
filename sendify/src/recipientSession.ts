import { RequestInterrupted, withRequestDeadline } from "./requestDeadline"

export type RecipientSession = {
  recipientSession: string
  /** Expiration time in Unix milliseconds. */
  expiresAt: number
}

export type RecipientSessionProvider = () => Promise<RecipientSession | null>

export const sessionUnavailable = "Your notification session is unavailable or expired."

export function createRecipientSessionSource(
  provider?: RecipientSessionProvider,
  options?: { suspended?: boolean },
) {
  let cached: RecipientSession | null = null
  let pending: Promise<RecipientSession | null> | undefined
  const suspended = options?.suspended === true

  return {
    enabled: Boolean(provider) && !suspended,
    suspended,
    async get(refresh?: RecipientSession): Promise<RecipientSession | null> {
      if (pending) return pending
      if (cached && cached !== refresh && cached.expiresAt > Date.now()) return cached
      if (!provider) return null

      cached = null
      pending = withRequestDeadline(() => Promise.resolve().then(provider)).then((session) => {
        if (session && typeof session.recipientSession === "string" &&
            /^[A-Za-z0-9_-]{43}$/.test(session.recipientSession) &&
            Number.isFinite(session.expiresAt) && session.expiresAt > Date.now()) {
          cached = session
        }
        return cached
      }).catch((error) => {
        if (error instanceof RequestInterrupted) throw error
        return null
      }).finally(() => {
        pending = undefined
      })
      return pending
    },
  }
}

export type RecipientSessionSource = ReturnType<typeof createRecipientSessionSource>
