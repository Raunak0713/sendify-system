const assert = require("node:assert/strict")
const { once } = require("node:events")
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { alertThresholds } = require("../dist/metrics")
const { createRelay } = require("../dist/relay")
const { until, within } = require("./fixtures/bounded.cjs")
const { sessionToken, startCompiledRelay, startConvexStub } = require("./fixtures/compiled-relay.cjs")

const publisherToken = "synthetic-publisher"
const sampleEventLoop = () => new Promise((resolve) => setTimeout(resolve, 50))

async function startRelay(t, { authorizePublication = async () => true, resolveRecipient } = {}) {
  t.mock.method(console, "info", () => {})
  t.mock.method(console, "warn", () => {})
  const relay = createRelay({
    publisherToken,
    resolveRecipient: resolveRecipient ?? (async (token) => ({
      projectId: "project", developerUserId: token.split("_")[1], expiresAt: Date.now() + 60_000,
    })),
    authorizePublication,
  })
  relay.server.listen(0, "127.0.0.1")
  await once(relay.server, "listening")
  const origin = `http://127.0.0.1:${relay.server.address().port}`
  const sockets = []
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    await relay.close()
  })
  let published = 0
  return {
    relay,
    subscribe(userId) {
      const socket = io(origin, {
        auth: { recipientSession: sessionToken("project", userId) },
        forceNew: true, reconnection: false, transports: ["websocket"],
      })
      sockets.push(socket)
      return socket
    },
    async publish(userIds) {
      const id = `notification${published++}`
      const response = await fetch(`${origin}/send-notification`, {
        method: "POST",
        signal: AbortSignal.timeout(5_000),
        headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ outboxId: id, attempt: 1, projectId: "project", notificationId: id, userIds, content: "Private text" }),
      })
      await response.arrayBuffer()
      return response.status
    },
  }
}

test("normal traffic is counted without an alert, and each report starts a new window", async (t) => {
  const { relay, subscribe, publish } = await startRelay(t)
  await within(once(subscribe("reader"), "connect"), "recipient connection")
  for (let index = 0; index < 6; index++) assert.equal(await publish(["reader", "offline"]), 200)

  const report = relay.reportMetrics()
  assert.deepEqual(report.connections, { active: 1, opened: 1, closed: 0, slowClosed: 0, unavailable: 0 })
  assert.deepEqual(report.publications.outcomes, { processed: 6 })
  assert.ok(report.publications.durationMs.max >= report.publications.durationMs.p50)
  assert.deepEqual(report.recipients, { intended: 12, offered: 6 })
  assert.ok(report.memoryMb.rss > 0 && report.memoryMb.heapLimit > report.memoryMb.heapUsed)
  assert.deepEqual(report.alerts, [])
  for (const secret of ["reader", "project", "Private text"]) assert.equal(JSON.stringify(report).includes(secret), false)

  const next = relay.reportMetrics()
  assert.deepEqual(next.connections, { active: 1, opened: 0, closed: 0, slowClosed: 0, unavailable: 0 })
  assert.deepEqual(next.publications.outcomes, {})
  assert.deepEqual(next.recipients, { intended: 0, offered: 0 })
})

test("an authorization outage is distinguishable from an overloaded process", async (t) => {
  await t.test("outage", async (t) => {
    const unavailable = async () => { throw new Error("Synthetic Convex outage") }
    const { relay, subscribe, publish } = await startRelay(t, { authorizePublication: unavailable, resolveRecipient: unavailable })
    await within(once(subscribe("reader"), "connect_error"), "refused connection")
    for (let index = 0; index < alertThresholds.minimumPublications; index++) assert.equal(await publish(["reader"]), 503)
    const report = relay.reportMetrics()
    assert.deepEqual(report.publications.outcomes, { RELAY_UNAVAILABLE: alertThresholds.minimumPublications })
    assert.equal(report.connections.unavailable, 1)
    assert.deepEqual(report.alerts, ["publications_failing", "subscriptions_unavailable"])
  })

  await t.test("blocked event loop", async (t) => {
    const { relay, publish } = await startRelay(t)
    // The monitor needs real samples on both sides of the block.
    await sampleEventLoop()
    const unblockedAt = performance.now() + 600
    while (performance.now() < unblockedAt);
    await sampleEventLoop()
    assert.equal(await publish(["reader"]), 200)
    const report = relay.reportMetrics()
    assert.ok(report.eventLoopDelayMs.p99 > alertThresholds.eventLoopP99Ms, JSON.stringify(report.eventLoopDelayMs))
    assert.deepEqual(report.publications.outcomes, { processed: 1 })
    assert.deepEqual(report.alerts, ["event_loop_slow"])
  })
})

test("mass disconnection raises the churn alert", async (t) => {
  const { relay, subscribe } = await startRelay(t)
  const sockets = Array.from({ length: alertThresholds.minimumClosedConnections }, (_, index) => subscribe(`reader${index}`))
  await within(Promise.all(sockets.map((socket) => once(socket, "connect"))), "recipient connections")
  assert.deepEqual(relay.reportMetrics().alerts, [])
  for (const socket of sockets) socket.disconnect()
  await until(() => relay.io.sockets.sockets.size === 0, "recipient disconnections")
  const report = relay.reportMetrics()
  assert.equal(report.connections.active, 0)
  assert.deepEqual(report.alerts, ["connection_churn"])
})

test("the compiled relay logs its metrics as one JSON line", async () => {
  const convex = await startConvexStub()
  let relay
  try {
    relay = await startCompiledRelay(convex.origin)
    assert.equal((await relay.publish({
      outboxId: "outbox", attempt: 1, projectId: "project", notificationId: "notification", userIds: ["offline"], content: "Private text",
    })).status, 200)
    relay.process.kill("SIGTERM")
    await within(relay.exited, "clean shutdown")
    const line = relay.output().split("\n").find((entry) => entry.includes("notification-relay-metrics"))
    const report = JSON.parse(line)
    assert.deepEqual(report.publications.outcomes, { processed: 1 })
    assert.deepEqual(report.recipients, { intended: 1, offered: 0 })
  } finally {
    relay?.process.kill("SIGKILL")
    await convex.close()
  }
})

test("every alert has a documented owner and response", () => {
  const readme = readFileSync(join(__dirname, "../README.md"), "utf8")
  const rows = [...readme.matchAll(/^\| `([a-z_]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)].map(([, name]) => name)
  const source = readFileSync(join(__dirname, "../src/metrics.ts"), "utf8")
  const alerts = [...source.matchAll(/^ {2}\| "([a-z_]+)"$/gm)].map(([, name]) => name)
  assert.ok(alerts.length > 0)
  assert.deepEqual(rows, alerts)
})
