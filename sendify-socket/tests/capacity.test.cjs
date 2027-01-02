const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { until, within } = require("./fixtures/bounded.cjs")
const { sessionToken, startCompiledRelay, startConvexStub } = require("./fixtures/compiled-relay.cjs")

// The declared batch: 4 projects, each with 100 recipients on two connections,
// publishing 6 full fan-outs, which is a project's whole 10-second recipient budget.
const projects = 4
const recipients = 100
const connectionsPerRecipient = 2
const publicationsPerProject = 6
const registrationsDuringBurst = 50

// Keep these equal to the capacity table in the README.
const targets = { publishP95: 1_000, registrationP95: 1_000, eventLoopP99: 250 }

const percentile = (values, rank) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * rank) - 1)]

test("the largest declared burst stays within the relay's latency targets and excess work is refused", { timeout: 60_000 }, async (t) => {
  const convex = await startConvexStub()
  const sockets = []
  let relay
  try {
    relay = await startCompiledRelay(convex.origin, ["--require", require.resolve("./fixtures/event-loop-monitor.cjs")])
    let received = 0
    const userIds = Array.from({ length: recipients }, (_, index) => `reader${index}`)

    async function register(projectId, userId) {
      const socket = io(relay.origin, {
        auth: { recipientSession: sessionToken(projectId, userId) },
        forceNew: true, reconnection: false, transports: ["websocket"],
      })
      sockets.push(socket)
      socket.on("new-notification", () => { received++ })
      const startedAt = performance.now()
      await within(new Promise((resolve, reject) => {
        socket.once("connect", resolve)
        socket.once("connect_error", reject)
      }), "recipient connection")
      return performance.now() - startedAt
    }

    // Connect the audience in groups that fit the operating system's pending-connection
    // queue (128 on macOS). The measured registrations below still arrive together.
    const audience = Array.from({ length: projects }, (_, project) => userIds.flatMap((userId) =>
      Array.from({ length: connectionsPerRecipient }, () => [`project${project}`, userId]))).flat()
    for (let start = 0; start < audience.length; start += 50) {
      await Promise.all(audience.slice(start, start + 50).map(([projectId, userId]) => register(projectId, userId)))
    }

    const publish = async (projectId, index) => {
      const startedAt = performance.now()
      const response = await relay.publish({
        schemaVersion: 1, outboxId: `outbox-${projectId}-${index}`, attempt: 1, projectId,
        notificationId: `notification-${projectId}-${index}`, userIds, content: "x".repeat(280),
      })
      return { response, body: await response.json(), elapsed: performance.now() - startedAt }
    }

    relay.process.send("start")
    await within(once(relay.process, "message"), "event-loop monitor")
    const registering = Promise.all(Array.from({ length: registrationsDuringBurst }, (_, index) =>
      register("registrations", `newcomer${index}`)))
    const published = await Promise.all(Array.from({ length: projects * publicationsPerProject }, (_, index) =>
      publish(`project${index % projects}`, Math.floor(index / projects))))
    const registrations = await registering
    const expected = projects * publicationsPerProject * recipients * connectionsPerRecipient
    await until(() => received >= expected, "delivery of the burst")
    relay.process.send("stop")
    const [eventLoop] = await within(once(relay.process, "message"), "event-loop monitor")

    for (const { response, body } of published) {
      assert.equal(response.status, 200)
      assert.deepEqual(body.routing, { offeredRecipientCount: recipients, offlineRecipientCount: 0 })
    }
    assert.equal(received, expected)

    const measured = {
      publishP95: percentile(published.map(({ elapsed }) => elapsed), 0.95),
      registrationP95: percentile(registrations, 0.95),
      eventLoopP99: eventLoop.p99,
    }
    t.diagnostic(`${expected} live events: ${JSON.stringify(Object.fromEntries(
      Object.entries({ ...measured, eventLoopMax: eventLoop.max }).map(([name, value]) => [name, Math.round(value)])))} ms`)
    for (const [name, target] of Object.entries(targets)) {
      assert.ok(measured[name] <= target, `${name} was ${Math.round(measured[name])} ms, over the ${target} ms target`)
    }

    // A cohort leaves and returns while every other subscription stays connected.
    relay.process.send("start")
    await within(once(relay.process, "message"), "event-loop monitor")
    const cohort = sockets.slice(0, registrationsDuringBurst)
    for (const socket of cohort) socket.disconnect()
    const returned = await Promise.all(cohort.map((_, index) => register("returning", `reader${index}`)))
    relay.process.send("stop")
    const [churn] = await within(once(relay.process, "message"), "event-loop monitor")
    const reconnectP95 = percentile(returned, 0.95)
    t.diagnostic(`${cohort.length} of ${sockets.length} reconnected: ${Math.round(reconnectP95)} ms p95, ${Math.round(churn.p99)} ms event-loop p99`)
    assert.ok(reconnectP95 <= targets.registrationP95)
    assert.ok(churn.p99 <= targets.eventLoopP99)

    const excess = await publish("project0", publicationsPerProject)
    assert.equal(excess.response.status, 429)
    assert.equal(excess.body.code, "RELAY_OVERLOADED")
    assert.ok(Number(excess.response.headers.get("Retry-After")) >= 1)
  } finally {
    for (const socket of sockets) socket.disconnect()
    relay?.process.kill("SIGKILL")
    await convex.close()
  }
})
