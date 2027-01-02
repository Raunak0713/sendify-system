const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { createRedisPeers } = require("../dist/peers")
const { until, within } = require("./fixtures/bounded.cjs")
const { startRedis } = require("./fixtures/redis.cjs")
const { startRelays } = require("./fixtures/relay-group.cjs")

for (const [name, breakRedis, peerOptions] of [
  ["closes its connections", async (redis) => redis.interrupt(), {}],
  ["stops answering", async (redis) => redis.stall(), { answerDeadlineMs: 200, checkIntervalMs: 300 }],
]) {
  test(`when Redis ${name}, each relay serves its own connections, and everyone catches up afterwards`, async (t) => {
    const redis = await startRedis()
    t.after(() => redis.close())
    const { relays: [a, b], subscribe } = await startRelays(t, redis.url, 2, peerOptions)
    const local = await subscribe(a.origin, "local")
    const remote = await subscribe(b.origin, "remote")
    assert.equal((await a.publish("before", ["local", "remote"])).routing.offeredRecipientCount, 2)

    await breakRedis(redis)
    const refused = await a.publish("during", ["local", "remote"])
    assert.equal(refused.status, 503)
    assert.equal(refused.code, "RELAY_UNAVAILABLE")
    assert.equal(refused.retryable, true)
    await until(() => local.received.includes("during"), "delivery on the relay that took the publication")
    assert.deepEqual(remote.received, ["before"])

    // Redis doesn't decide readiness: taking every relay out of service would end live updates.
    for (const { origin } of [a, b]) assert.equal((await fetch(`${origin}/readyz`)).status, 200)
    assert.ok(local.socket.connected && remote.socket.connected)
    await subscribe(a.origin, "newcomer")

    // After the interruption, clients of both relays reconnect, which makes the SDK read history.
    const reconnected = [local, remote].map(({ socket }) => within(once(socket, "connect"), "reconnection after recovery"))
    if (name === "closes its connections") await redis.restore()
    let retried
    await until(async () => {
      retried = await a.publish("during", ["local", "remote"])
      return retried.status === 200
    }, "recovery without a restart")
    await Promise.all(reconnected)
    await until(async () => (await a.publish("after", ["local", "remote"])).routing?.offeredRecipientCount === 2, "publication after recovery")
    await until(() => [local, remote].every(({ received }) => received.includes("after")), "delivery after recovery")
    assert.equal(local.received.filter((id) => id === "during").length, 1)
  })
}

test("a relay that can't reach Redis doesn't start", async (t) => {
  const redis = await startRedis()
  await redis.interrupt()
  t.after(() => redis.close())
  const peers = createRedisPeers({ url: redis.url, namespace: "unused", startDeadlineMs: 200 })
  await assert.rejects(peers.start({ offerHere: () => [], onRejoined() {} }), /^Error: REDIS_URL is unreachable$/)
  await peers.close()
})
