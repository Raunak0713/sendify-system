// The release gate for more than one relay: the compiled executable, replaced one process at a time.
const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { until, within } = require("./fixtures/bounded.cjs")
const { sessionToken, startCompiledRelay, startConvexStub } = require("./fixtures/compiled-relay.cjs")
const { startLoadBalancer } = require("./fixtures/load-balancer.cjs")
const { startRedis } = require("./fixtures/redis.cjs")

test("recipients keep receiving while two compiled relays are replaced one at a time", { timeout: 60_000 }, async (t) => {
  const convex = await startConvexStub()
  const redis = await startRedis()
  const relays = []
  const sockets = []
  let balancer
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    for (const relay of relays) relay.process.kill("SIGKILL")
    await balancer?.close()
    await redis.close()
    await convex.close()
  })
  const start = async () => {
    const relay = await startCompiledRelay(convex.origin, [], undefined, { REDIS_URL: redis.url })
    relays.push(relay)
    return relay
  }

  let [a, b] = await Promise.all([start(), start()])
  balancer = await startLoadBalancer([a.origin, b.origin])
  const readers = await Promise.all(["first", "second", "third", "fourth"].map(async (userId) => {
    const socket = io(balancer.origin, {
      auth: { recipientSession: sessionToken("project", userId) },
      forceNew: true, reconnectionDelay: 50, reconnectionDelayMax: 200, transports: ["websocket"],
    })
    sockets.push(socket)
    const received = []
    socket.on("new-notification", ({ notificationId }) => received.push(notificationId))
    await within(once(socket, "connect"), `connection of ${userId}`)
    return { socket, userId, received }
  }))
  assert.deepEqual(new Set(balancer.requests.map(({ origin }) => origin)), new Set([a.origin, b.origin]))

  // The outbox does the same: it retries a publication that wasn't fully routed.
  const accepted = []
  async function publish(relay, notificationId) {
    await until(async () => {
      const response = await relay.publish({
        schemaVersion: 1, outboxId: notificationId, attempt: 1, projectId: "project", notificationId,
        userIds: readers.map(({ userId }) => userId), content: "Synthetic text",
      })
      const body = await response.json()
      assert.ok(response.ok || body.retryable, `${notificationId}: ${response.status} ${body.code}`)
      return response.ok
    }, `publication ${notificationId}`)
    accepted.push(notificationId)
  }
  const everyoneReceived = (id) => until(() => readers.every(({ received }) => received.includes(id)), `delivery of ${id}`)

  await publish(a, "before")
  await everyoneReceived("before")

  async function replace(outgoing, remaining, step) {
    const incoming = await start()
    balancer.route(remaining.origin, incoming.origin)
    outgoing.process.kill("SIGTERM")
    await publish(remaining, `during-${step}`)
    assert.deepEqual(await within(outgoing.exited, `clean shutdown in step ${step}`), { code: 0, signal: null })
    await until(() => readers.every(({ socket }) => socket.connected), `reconnection in step ${step}`)
    // One sent to each relay, so both directions between them are used.
    await publish(remaining, `remaining-${step}`)
    await publish(incoming, `incoming-${step}`)
    await everyoneReceived(`remaining-${step}`)
    await everyoneReceived(`incoming-${step}`)
    return incoming
  }
  a = await replace(a, b, "first")
  b = await replace(b, a, "second")

  for (const { userId, received } of readers) {
    assert.equal(new Set(received).size, received.length, `${userId} received a notification twice`)
    // History supplies what was sent while a client was between relays.
    const missed = accepted.filter((id) => !received.includes(id))
    assert.ok(missed.every((id) => id.startsWith("during-")), `${userId} missed ${missed}`)
  }
  t.diagnostic(process.env.REDIS_TEST_URL ? "Used a real Redis server" : "Used the Redis stand-in")
})

test("a crashed relay doesn't stop publications, and its clients move to the other one", { timeout: 30_000 }, async (t) => {
  const convex = await startConvexStub()
  const redis = await startRedis()
  const relays = await Promise.all([0, 1].map(() => startCompiledRelay(convex.origin, [], undefined, { REDIS_URL: redis.url })))
  const [crashing, remaining] = relays
  const balancer = await startLoadBalancer([crashing.origin])
  const socket = io(balancer.origin, {
    auth: { recipientSession: sessionToken("project", "reader") }, forceNew: true, reconnectionDelay: 50, transports: ["websocket"],
  })
  t.after(async () => {
    socket.disconnect()
    for (const relay of relays) relay.process.kill("SIGKILL")
    await balancer.close()
    await redis.close()
    await convex.close()
  })
  await within(once(socket, "connect"), "first connection")
  balancer.route(remaining.origin)
  const reconnected = once(socket, "connect")
  crashing.process.kill("SIGKILL")
  await within(reconnected, "connection to the other relay")

  const received = once(socket, "new-notification")
  const response = await remaining.publish({
    outboxId: "after", attempt: 1, projectId: "project", notificationId: "after", userIds: ["reader"], content: "Synthetic text",
  })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).routing, { offeredRecipientCount: 1, offlineRecipientCount: 0 })
  assert.equal((await within(received, "delivery after the crash"))[0].notificationId, "after")
})
