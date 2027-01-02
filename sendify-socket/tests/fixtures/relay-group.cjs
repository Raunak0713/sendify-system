// Two or more relays in this process, joined through Redis.
const { randomUUID } = require("node:crypto")
const { once } = require("node:events")
const { io } = require("socket.io-client")
const { createRedisPeers } = require("../../dist/peers")
const { createRelay } = require("../../dist/relay")
const { within } = require("./bounded.cjs")
const { sessionToken } = require("./compiled-relay.cjs")

const publisherToken = "synthetic-publisher"

async function startRelays(t, redisUrl, count = 2, peerOptions = {}) {
  for (const method of ["info", "warn"]) t.mock.method(console, method, () => {})
  const namespace = `sendify-relay-test:${randomUUID()}`
  const sockets = []
  const relays = []
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    await within(Promise.all(relays.map(({ relay }) => relay.close())), "relay shutdown")
  })

  async function start() {
    const relay = createRelay({
      publisherToken,
      // Fixture session tokens encode their recipient.
      resolveRecipient: async (token) => {
        const [projectId, developerUserId] = token.split("_")
        return { projectId, developerUserId, expiresAt: 4_000_000_000_000 }
      },
      authorizePublication: async () => true,
      ...(redisUrl ? { peers: createRedisPeers({ url: redisUrl, namespace, ...peerOptions }) } : {}),
    })
    await within(relay.joinPeers(), "joining the other relays")
    relay.server.listen(0, "127.0.0.1")
    await within(once(relay.server, "listening"), "relay startup")
    const origin = `http://127.0.0.1:${relay.server.address().port}`
    const member = {
      relay,
      origin,
      async publish(notificationId, userIds, projectId = "project") {
        const response = await fetch(`${origin}/send-notification`, {
          method: "POST",
          signal: AbortSignal.timeout(5_000),
          headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            schemaVersion: 1, outboxId: notificationId, attempt: 1, projectId, notificationId, userIds, content: "Synthetic text",
          }),
        })
        return { status: response.status, ...await response.json() }
      },
    }
    relays.push(member)
    return member
  }

  /** Connects a recipient to an address and records the notifications it receives. */
  async function subscribe(origin, userId, options = {}) {
    const socket = io(origin, {
      auth: { recipientSession: sessionToken("project", userId) },
      forceNew: true, reconnectionDelay: 20, reconnectionDelayMax: 100, transports: ["websocket"], ...options,
    })
    sockets.push(socket)
    const received = []
    socket.on("new-notification", ({ notificationId }) => received.push(notificationId))
    await within(once(socket, "connect"), `connection of ${userId}`)
    return { socket, received }
  }

  for (let index = 0; index < count; index++) await start()
  return { relays, start, subscribe }
}

module.exports = { startRelays }
