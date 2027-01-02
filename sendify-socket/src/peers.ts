import { randomUUID } from "node:crypto"
import { createClient } from "@redis/client"
import type { NotificationEvent } from "./publication"

export type Offer = {
  projectId: string
  notificationId: string
  userIds: string[]
  event: NotificationEvent
}

/** Positions in `userIds` of the recipients that were offered the event. */
export type OfferedRecipients = number[]

type PeerHandlers = {
  offerHere: (offer: Offer) => OfferedRecipients
  /** Offers from other processes were missed, and can be received again. */
  onRejoined: () => void
}

/** Connects relay processes, so a publication reaches recipients connected to any of them. */
export type RelayPeers = {
  /** Resolves once this process can send and receive offers. */
  start(handlers: PeerHandlers): Promise<void>
  /** Asks every other process to offer the event. Rejects unless all of them answer. */
  offer(offer: Offer): Promise<OfferedRecipients>
  close(): Promise<void>
}

type RedisPeersOptions = {
  url: string
  /** Separates environments that share a Redis server. */
  namespace: string
  answerDeadlineMs?: number
  startDeadlineMs?: number
  /** How often each Redis connection is checked, and how long it has to answer. */
  checkIntervalMs?: number
}

const maxReconnectDelayMs = 2_000

// Socket.IO's Redis adapter isn't used: it ignores failed publishes, which Node.js treats as a
// fatal error, and a room broadcast can't report offers or apply the pending-event limit.
export function createRedisPeers({
  url, namespace, answerDeadlineMs = 1_000, startDeadlineMs = 10_000, checkIntervalMs = 10_000,
}: RedisPeersOptions): RelayPeers {
  const self = randomUUID()
  const offers = `${namespace}:offers`
  const answersTo = (relay: string) => `${namespace}:answers:${relay}`

  const publisher = createClient({
    url,
    RESP: 2,
    maintNotifications: "disabled",
    // Fail an offer at once while disconnected. The outbox retries it.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5_000,
      reconnectStrategy: (retries) => Math.min(maxReconnectDelayMs, 50 * 2 ** Math.min(retries, 6)),
    },
  })
  // A subscribed connection can't be used for other commands.
  const subscriber = publisher.duplicate()

  let connected = true
  let closed = false
  function reportState() {
    const now = publisher.isReady && subscriber.isReady
    if (closed || now === connected) return
    connected = now
    // Fixed text only. Client errors can contain the server address.
    const entry = { operation: "notification-relay-peers", state: now ? "connected" : "disconnected" }
    if (now) console.info(entry)
    else console.warn(entry)
  }
  for (const client of [publisher, subscriber]) {
    client.on("error", reportState)
    client.on("ready", reportState)
  }

  // The client notices a closed connection, but not one that stopped answering while writes
  // still succeed. Replacing the connection keeps its subscriptions.
  let checks: ReturnType<typeof setInterval> | undefined
  async function check(client: typeof publisher) {
    if (!client.isReady) return
    let deadline: ReturnType<typeof setTimeout> | undefined
    const answered = await Promise.race([
      client.ping().then(() => true, () => true),
      new Promise<boolean>((resolve) => { deadline = setTimeout(() => resolve(false), checkIntervalMs * 0.9) }),
    ])
    clearTimeout(deadline)
    if (answered || closed) return
    client.destroy()
    reportState()
    await client.connect().catch(() => {})
  }

  const pending = new Map<string, (offered: OfferedRecipients) => void>()

  function answer(relay: string, id: string, offered: OfferedRecipients) {
    // The asking process times out and returns a retryable error if this is lost.
    publisher.publish(answersTo(relay), JSON.stringify({ id, offered })).catch(() => {})
  }

  return {
    async start({ offerHere, onRejoined }) {
      let deadline: ReturnType<typeof setTimeout> | undefined
      const ready = (async () => {
        await Promise.all([publisher.connect(), subscriber.connect()])
        await subscriber.subscribe(answersTo(self), (message) => {
          const { id, offered } = JSON.parse(message) as { id: string; offered: OfferedRecipients }
          pending.get(id)?.(offered)
        })
        await subscriber.subscribe(offers, (message) => {
          const { id, from, offer } = JSON.parse(message) as { id: string; from: string; offer: Offer }
          // This process already offered its own, but the server counted it as a receiver.
          if (from === self) pending.get(id)?.([])
          else answer(from, id, offerHere(offer))
        })
      })()
      try {
        await Promise.race([ready, new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error("REDIS_URL is unreachable")), startDeadlineMs)
        })])
      } finally {
        clearTimeout(deadline)
      }
      // The client restores its subscriptions before it is ready again.
      subscriber.on("ready", onRejoined)
      checks = setInterval(() => { for (const client of [publisher, subscriber]) void check(client) }, checkIntervalMs)
    },

    async offer(offer) {
      const id = randomUUID()
      let deadline: ReturnType<typeof setTimeout> | undefined
      try {
        return await new Promise<OfferedRecipients>((resolve, reject) => {
          const offered: OfferedRecipients = []
          let answers = 0
          let receivers: number | undefined
          const settle = () => { if (answers === receivers) resolve(offered) }
          deadline = setTimeout(() => reject(new Error("A relay process didn't answer")), answerDeadlineMs)
          pending.set(id, (theirs) => {
            offered.push(...theirs)
            answers++
            settle()
          })
          publisher.publish(offers, JSON.stringify({ id, from: self, offer })).then((count) => {
            receivers = count
            // Without its own subscription, this process can't receive the answers either.
            if (receivers === 0) reject(new Error("This relay process isn't subscribed"))
            settle()
          }, reject)
        })
      } finally {
        clearTimeout(deadline)
        pending.delete(id)
      }
    },

    async close() {
      closed = true
      clearInterval(checks)
      for (const client of [subscriber, publisher]) if (client.isOpen) client.destroy()
    },
  }
}
