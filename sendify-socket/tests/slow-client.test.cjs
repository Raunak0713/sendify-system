const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { until, within } = require("./fixtures/bounded.cjs")
const { createRelay, MAX_PENDING_EVENTS } = require("../dist/relay")

const publisherToken = "synthetic-publisher"

test("a stalled client is closed at the pending limit while another keeps receiving", { timeout: 60_000 }, async (t) => {
  t.mock.method(console, "info", () => {})
  const relay = createRelay({
    publisherToken,
    resolveRecipient: async (token) => ({
      projectId: "project", developerUserId: token.startsWith("slow") ? "slow" : "fast", expiresAt: Date.now() + 120_000,
    }),
    authorizePublication: async () => true,
    publicationBudget: { publisherRequests: 100_000, projectRecipients: 100_000, concurrentPerProject: 32 },
  })
  relay.server.listen(0, "127.0.0.1")
  await once(relay.server, "listening")
  const origin = `http://127.0.0.1:${relay.server.address().port}`
  const sockets = []
  async function connect(name) {
    const socket = io(origin, {
      auth: { recipientSession: name.padEnd(43, "x") }, forceNew: true, transports: ["websocket"], reconnectionDelay: 50,
    })
    sockets.push(socket)
    await within(once(socket, "connect"), `${name} connection`)
    return socket
  }
  const sentAt = new Map()
  const publish = async (notificationId) => {
    sentAt.set(notificationId, performance.now())
    const response = await fetch(`${origin}/send-notification`, {
      method: "POST",
      signal: AbortSignal.timeout(5_000),
      headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        outboxId: notificationId, attempt: 1, projectId: "project", notificationId, userIds: ["fast", "slow"],
        content: "é".repeat(280), buttonText: "Open", buttonUrl: `https://app.example/${"x".repeat(480)}`,
      }),
    })
    assert.equal(response.status, 200)
    return (await response.json()).routing
  }

  try {
    const fast = await connect("fast")
    const slow = await connect("slow")
    const delays = new Map()
    fast.on("new-notification", ({ notificationId }) => delays.set(notificationId, performance.now() - sentAt.get(notificationId)))
    const slowConnection = relay.io.sockets.sockets.get(slow.id)

    // Stop reading from the client's TCP connection, so the kernel buffers fill up first.
    const tcp = slow.io.engine.transport.ws._socket
    tcp.pause()

    let published = 0
    let highest = 0
    while (slowConnection.connected && published < 5_000) {
      const routing = await Promise.all(Array.from({ length: 20 }, async () => {
        const result = await publish(`notification-${published++}`)
        highest = Math.max(highest, slowConnection.conn.writeBuffer.length)
        return result
      }))
      if (slowConnection.connected) assert.ok(routing.every(({ offeredRecipientCount }) => offeredRecipientCount === 2))
    }
    assert.equal(slowConnection.connected, false, `${highest} events were waiting after ${published} publications`)
    assert.ok(highest > MAX_PENDING_EVENTS / 2, `only ${highest} events were ever waiting`)
    assert.ok(highest <= MAX_PENDING_EVENTS, `${highest} events were waiting`)
    assert.deepEqual(await publish("after-close"), { offeredRecipientCount: 1, offlineRecipientCount: 1 })
    assert.equal(relay.io.sockets.sockets.size, 1)

    await until(() => delays.size > published, "delivery to the other client")
    assert.equal(delays.size, published + 1)
    const sorted = [...delays.values()].sort((a, b) => a - b)
    const p95 = sorted[Math.floor(sorted.length * 0.95)]
    t.diagnostic(`${published} events before the limit closed the stalled client. Other client: ${Math.round(p95)} ms p95`)
    assert.ok(p95 < 1_000)

    // Once the network returns, the client reconnects without help. The SDK then reloads history.
    const reconnected = once(slow, "connect")
    tcp.resume()
    await within(reconnected, "stalled client reconnection")
    const received = new Promise((resolve) => slow.on("new-notification", ({ notificationId }) => {
      if (notificationId === "after-recovery") resolve()
    }))
    assert.deepEqual(await publish("after-recovery"), { offeredRecipientCount: 2, offlineRecipientCount: 0 })
    await within(received, "delivery after reconnection")
  } finally {
    for (const socket of sockets) socket.disconnect()
    await relay.close()
  }
})
