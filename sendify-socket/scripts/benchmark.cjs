// Measures one relay process while connections, fan-out, and churn vary one at a time.
// Everything is synthetic and on loopback: the relay, its recipients, and the Convex stand-in.
// Usage: npm run benchmark [-- <scenario name>]
const { once } = require("node:events")
const { availableParallelism, cpus } = require("node:os")
const { setTimeout: delay } = require("node:timers/promises")
const { io } = require("socket.io-client")
const { within, until } = require("../tests/fixtures/bounded.cjs")
const { sessionToken, startCompiledRelay, startConvexStub } = require("../tests/fixtures/compiled-relay.cjs")

const projects = 9
const publicationsPerSecond = 5
const seconds = 5
const baseline = { connections: 900, fanout: 20, churnPerSecond: 0 }
const scenarios = {
  baseline,
  "fewer connections": { ...baseline, connections: 300 },
  "more connections": { ...baseline, connections: 1_800 },
  "single recipient": { ...baseline, fanout: 1 },
  "largest fan-out": { ...baseline, fanout: 100 },
  "moderate churn": { ...baseline, churnPerSecond: 20 },
  "heavy churn": { ...baseline, churnPerSecond: 60 },
}

// Keep these equal to the benchmark table in the README.
const ceilings = { deliveryP95: 250, publishP95: 250, connectP95: 500, eventLoopP99: 100, cpuPercent: 80, rssMb: 400 }

const percentile = (values, rank) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * rank) - 1] ?? 0
}

async function measure({ connections, fanout, churnPerSecond }) {
  const convex = await startConvexStub()
  const sockets = new Set()
  let relay
  try {
    relay = await startCompiledRelay(convex.origin, ["--require", require.resolve("../tests/fixtures/event-loop-monitor.cjs")])
    const sentAt = new Map()
    const deliveries = []
    const recipientsPerProject = Math.floor(connections / projects)

    async function connect(projectId, userId) {
      const socket = io(relay.origin, {
        auth: { recipientSession: sessionToken(projectId, userId) }, forceNew: true, reconnection: false, transports: ["websocket"],
      })
      sockets.add(socket)
      socket.on("new-notification", ({ notificationId }) => deliveries.push(performance.now() - sentAt.get(notificationId)))
      const startedAt = performance.now()
      await within(new Promise((resolve, reject) => {
        socket.once("connect", resolve)
        socket.once("connect_error", reject)
      }), "recipient connection")
      return { socket, elapsed: performance.now() - startedAt }
    }

    const audience = Array.from({ length: projects * recipientsPerProject }, (_, index) =>
      [`project${index % projects}`, `reader${Math.floor(index / projects)}`])
    // Stay within the operating system's queue of pending connections.
    for (let start = 0; start < audience.length; start += 50) {
      await Promise.all(audience.slice(start, start + 50).map((recipient) => connect(...recipient)))
    }

    const connectTimes = []
    // Churning connections belong to another project, so the expected deliveries stay exact.
    async function churn(index) {
      const { socket, elapsed } = await connect("churning", `visitor${index}`)
      connectTimes.push(elapsed)
      await delay(500)
      socket.disconnect()
      sockets.delete(socket)
    }
    const publishTimes = []
    async function publish(index) {
      const notificationId = `notification${index}`
      const userIds = Array.from({ length: fanout }, (_, offset) => `reader${(index + offset) % recipientsPerProject}`)
      const startedAt = performance.now()
      sentAt.set(notificationId, startedAt)
      const response = await relay.publish({
        schemaVersion: 1, outboxId: notificationId, attempt: 1, projectId: `project${index % projects}`,
        notificationId, userIds, content: "x".repeat(280),
      })
      const { routing } = await response.json()
      if (routing?.offeredRecipientCount !== fanout) throw new Error(`Publication returned ${response.status}`)
      publishTimes.push(performance.now() - startedAt)
    }

    relay.process.send("start")
    await within(once(relay.process, "message"), "relay monitor")
    const startedAt = performance.now()
    const work = []
    const schedule = (perSecond, run) => {
      for (let index = 0; index < perSecond * seconds; index++) {
        work.push(delay(Math.max(0, index * 1_000 / perSecond - (performance.now() - startedAt))).then(() => run(index)))
      }
    }
    schedule(publicationsPerSecond, publish)
    if (churnPerSecond > 0) schedule(churnPerSecond, churn)
    await Promise.all(work)
    const expected = publicationsPerSecond * seconds * fanout
    await until(() => deliveries.length >= expected, "delivery of every event")
    relay.process.send("stop")
    const [usage] = await within(once(relay.process, "message"), "relay monitor")
    return {
      deliveryP50: percentile(deliveries, 0.5), deliveryP95: percentile(deliveries, 0.95),
      publishP95: percentile(publishTimes, 0.95), connectP95: percentile(connectTimes, 0.95),
      eventLoopP99: usage.p99, cpuPercent: usage.cpuPercent, rssMb: usage.rssMb,
    }
  } finally {
    for (const socket of sockets) socket.disconnect()
    relay?.process.kill("SIGKILL")
    await convex.close()
  }
}

async function run() {
  const [only] = process.argv.slice(2)
  if (only && !scenarios[only]) throw new Error(`Scenarios: ${Object.keys(scenarios).join(", ")}`)
  const over = []
  console.log(`Node.js ${process.version}, ${process.platform} ${process.arch}, ${availableParallelism()} x ${cpus()[0]?.model ?? "unknown CPU"}`)
  console.log(`${publicationsPerSecond} publications a second for ${seconds} seconds in each scenario\n`)
  console.log("| Scenario | Connections | Fan-out | Churn/s | Delivery p50 / p95 ms | Publish p95 ms | Connect p95 ms | Event loop p99 ms | CPU % | Memory MB |")
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
  for (const [name, scenario] of Object.entries(scenarios)) {
    if (only && name !== only) continue
    const result = await measure(scenario)
    const n = (key) => Math.round(result[key])
    console.log(`| ${name} | ${scenario.connections} | ${scenario.fanout} | ${scenario.churnPerSecond} | ${n("deliveryP50")} / ${n("deliveryP95")} | ${n("publishP95")} | ${scenario.churnPerSecond ? n("connectP95") : "-"} | ${n("eventLoopP99")} | ${n("cpuPercent")} | ${n("rssMb")} |`)
    for (const [key, ceiling] of Object.entries(ceilings)) {
      if (result[key] > ceiling) over.push(`${name}: ${key} was ${n(key)}, over ${ceiling}`)
    }
  }
  if (over.length > 0) throw new Error(`Over the ceiling:\n${over.join("\n")}`)
  console.log("\nEvery scenario delivered every event within the ceilings.")
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
