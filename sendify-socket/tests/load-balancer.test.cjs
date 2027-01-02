// The transport contract in the README, behind a balancer that routes each request on its own.
const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { setTimeout: delay } = require("node:timers/promises")
const { until, within } = require("./fixtures/bounded.cjs")
const { startLoadBalancer } = require("./fixtures/load-balancer.cjs")
const { startRedis } = require("./fixtures/redis.cjs")
const { startRelays } = require("./fixtures/relay-group.cjs")

// Keep these equal to the SDK's options in sendify/src/hooks/useNotificationSocket.ts.
const sdkTransports = { transports: ["websocket", "polling"], tryAllTransports: true }
const idleTimeoutMs = 400

async function startGroup(t, options, pingInterval = 100) {
  const redis = await startRedis()
  t.after(() => redis.close())
  const group = await startRelays(t, redis.url)
  for (const { relay } of group.relays) relay.io.engine.opts.pingInterval = pingInterval
  const balancer = await startLoadBalancer(group.relays.map(({ origin }) => origin), options)
  t.after(() => balancer.close())
  return { ...group, balancer }
}

async function surviveRemoval({ relays: [a, b], balancer }, reader, transport) {
  const reconnected = once(reader.socket, "connect")
  balancer.route(b.origin)
  await a.relay.close()
  await within(reconnected, "reconnection after a relay was removed")
  assert.equal(reader.socket.io.engine.transport.name, transport)
  assert.equal((await b.publish("after-removal", ["reader"])).routing.offeredRecipientCount, 1)
  await until(() => reader.received.includes("after-removal"), "delivery after a relay was removed")
}

test("WebSocket connections need no affinity, stay open while idle, and move when a relay is removed", async (t) => {
  const group = await startGroup(t, { idleTimeoutMs })
  const { relays: [a, b], balancer, subscribe } = group
  const reader = await subscribe(balancer.origin, "reader", sdkTransports)
  await Promise.all(["second", "third", "fourth"].map((userId) => subscribe(balancer.origin, userId, sdkTransports)))
  assert.ok(balancer.requests.every(({ transport }) => transport === "websocket"))
  assert.deepEqual([a, b].map(({ relay }) => relay.io.sockets.sockets.size), [2, 2])

  const { id } = reader.socket
  await delay(idleTimeoutMs * 2.5)
  assert.equal(reader.socket.id, id)
  assert.equal((await b.publish("after-idle", ["reader"])).routing.offeredRecipientCount, 1)
  await until(() => reader.received.includes("after-idle"), "delivery after idle time")
  await surviveRemoval(group, reader, "websocket")
})

test("an idle timeout shorter than the relay's ping interval drops connections", async (t) => {
  const { balancer, subscribe } = await startGroup(t, { idleTimeoutMs: 100 }, 5_000)
  const reader = await subscribe(balancer.origin, "reader", { ...sdkTransports, reconnection: false })
  const [reason] = await within(once(reader.socket, "disconnect"), "idle disconnection")
  assert.equal(reason, "transport close")
})

test("with source affinity, long polling works where WebSockets are blocked", async (t) => {
  const group = await startGroup(t, { affinity: "source", websocket: false, idleTimeoutMs })
  const { relays: [, b], balancer, subscribe } = group
  const reader = await subscribe(balancer.origin, "reader", sdkTransports)
  assert.equal(reader.socket.io.engine.transport.name, "polling")
  const { id } = reader.socket
  await delay(idleTimeoutMs * 1.5)
  assert.equal(reader.socket.id, id)
  assert.equal((await b.publish("polled", ["reader"])).routing.offeredRecipientCount, 1)
  await until(() => reader.received.includes("polled"), "delivery over long polling")
  await surviveRemoval(group, reader, "polling")
})

test("with source affinity, a connection that starts with long polling upgrades", async (t) => {
  const { balancer, subscribe } = await startGroup(t, { affinity: "source" })
  const reader = await subscribe(balancer.origin, "reader", { transports: ["polling", "websocket"] })
  await until(() => reader.socket.io.engine.transport.name === "websocket", "upgrade to WebSocket")
})

test("without affinity, long polling can't connect", async (t) => {
  const { balancer, subscribe } = await startGroup(t, { websocket: false })
  await assert.rejects(
    within(subscribe(balancer.origin, "reader", { ...sdkTransports, reconnection: false }), "connection", 1_000),
    /Timed out/,
  )
  assert.ok(balancer.requests.length > 1)
})

test("the relay pings every 25 seconds, as the README tells operators", async (t) => {
  const { relays: [{ relay }] } = await startRelays(t, undefined, 1)
  assert.equal(relay.io.engine.opts.pingInterval, 25_000)
  assert.equal(relay.io.engine.opts.pingTimeout, 20_000)
})
