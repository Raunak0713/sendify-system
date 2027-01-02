const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { version } = require("../package.json")
const { sessionToken, startCompiledRelay, startConvexStub } = require("./fixtures/compiled-relay.cjs")

const requestId = "3f1f5a50-0d7c-4e5b-9a51-5f3f6c1f7a10"
const publication = {
  schemaVersion: 1,
  outboxId: "smoke-outbox",
  attempt: 1,
  projectId: "smokeproject",
  notificationId: "smoke-notification",
  userIds: ["smokereader", "offlinereader"],
  content: "Private synthetic smoke text",
}

function within(promise, stage) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out: ${stage}`)), 5_000) }),
  ]).finally(() => clearTimeout(timer))
}

test("the compiled relay becomes ready, publishes with a traceable log, and exits cleanly on SIGTERM", async () => {
  const convex = await startConvexStub()
  let relay
  let socket
  try {
    relay = await startCompiledRelay(convex.origin)
    assert.ok(relay.output().startsWith(`Socket relay ${version} starting in test\n`))
    const live = await fetch(`${relay.origin}/livez`)
    assert.equal(live.status, 200)
    assert.deepEqual(await live.json(), { status: "live", version, revision: "unknown" })
    const ready = await fetch(`${relay.origin}/readyz`)
    assert.equal(ready.status, 200)
    assert.deepEqual(await ready.json(), { status: "ready" })

    const denied = await relay.publish(publication, { token: "another-token" })
    assert.equal(denied.status, 401)
    assert.equal((await denied.json()).code, "PUBLISHER_UNAUTHORIZED")

    const recipientSession = sessionToken("smokeproject", "smokereader")
    socket = io(relay.origin, { auth: { recipientSession }, reconnection: false, transports: ["websocket"] })
    await within(once(socket, "connect"), "recipient connection")
    const delivery = once(socket, "new-notification")
    const accepted = await relay.publish(publication, { requestId })
    assert.equal(accepted.status, 200)
    assert.deepEqual((await accepted.json()).routing, { offeredRecipientCount: 1, offlineRecipientCount: 1 })
    const [event] = await within(delivery, "live notification")
    assert.deepEqual(event, {
      schemaVersion: 1, notificationId: publication.notificationId, content: publication.content,
    })

    const disconnected = once(socket, "disconnect")
    relay.process.kill("SIGTERM")
    const [reason] = await within(disconnected, "client disconnect")
    // Clients reconnect automatically after a transport close, unlike a server-requested disconnect.
    assert.match(reason, /^transport (close|error)$/)
    assert.deepEqual(await within(relay.exited, "clean shutdown"), { code: 0, signal: null })

    const log = relay.output()
    for (const expected of [
      "notification-relay-publication", `serviceVersion: '${version}'`, requestId, "outcome: 'processed'", "durationMs:",
      "Socket relay stopped",
    ]) assert.ok(log.includes(expected), `${expected} missing from:\n${log}`)
    for (const secret of [
      "smokereader", "offlinereader", recipientSession, publication.content, "synthetic-relay-publisher-token",
    ]) assert.equal(log.includes(secret), false, `Relay logs exposed ${secret}`)
  } finally {
    socket?.disconnect()
    relay?.process.kill("SIGKILL")
    await convex.close()
  }
})

test("draining drops readiness, refuses new work, and lets an admitted publication finish", async () => {
  let release
  let admitted
  const held = new Promise((resolve) => { release = resolve })
  const authorizing = new Promise((resolve) => { admitted = resolve })
  const convex = await startConvexStub({ authorize: async () => { admitted(); await held; return true } })
  let relay
  try {
    relay = await startCompiledRelay(convex.origin)
    const active = relay.publish(publication)
    await within(authorizing, "publication admission")
    relay.process.kill("SIGTERM")

    await within((async () => {
      while ((await fetch(`${relay.origin}/readyz`)).status !== 503) await new Promise((resolve) => setTimeout(resolve, 10))
    })(), "readiness drop")
    assert.equal((await fetch(`${relay.origin}/livez`)).status, 200)
    const refused = await relay.publish({ ...publication, notificationId: "late-notification" })
    assert.equal(refused.status, 503)
    assert.equal((await refused.json()).retryable, true)

    release()
    assert.equal((await active).status, 200)
    assert.deepEqual(await within(relay.exited, "drained shutdown"), { code: 0, signal: null })
    assert.equal(convex.publications.length, 1)
  } finally {
    release()
    relay?.process.kill("SIGKILL")
    await convex.close()
  }
})
