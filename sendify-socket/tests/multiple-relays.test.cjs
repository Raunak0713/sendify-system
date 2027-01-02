const assert = require("node:assert/strict")
const { test } = require("node:test")
const { until } = require("./fixtures/bounded.cjs")
const { startRedis } = require("./fixtures/redis.cjs")
const { startRelays } = require("./fixtures/relay-group.cjs")

const routed = (offeredRecipientCount, offlineRecipientCount) => ({ offeredRecipientCount, offlineRecipientCount })

test("a publication reaches recipients connected to another relay, once each", async (t) => {
  const redis = await startRedis()
  t.after(() => redis.close())
  const { relays: [a, b, c], subscribe } = await startRelays(t, redis.url, 3)
  const remote = await subscribe(b.origin, "remote")
  const bothFirst = await subscribe(a.origin, "both")
  const bothSecond = await subscribe(c.origin, "both")
  const bystander = await subscribe(b.origin, "bystander")

  const first = await a.publish("first", ["remote", "both", "offline"])
  assert.equal(first.status, 200)
  // A recipient with connections to two relays counts once.
  assert.deepEqual(first.routing, routed(2, 1))

  // A retry can arrive at any relay. It returns the same counts and offers nothing again.
  for (const relay of [a, b, c]) assert.deepEqual((await relay.publish("first", ["remote", "both", "offline"])).routing, routed(2, 1))
  assert.deepEqual((await c.publish("second", ["remote", "both"])).routing, routed(2, 0))
  await until(() => [remote, bothFirst, bothSecond].every(({ received }) => received.includes("second")), "second notification")
  for (const { received } of [remote, bothFirst, bothSecond]) assert.deepEqual(received, ["first", "second"])

  // Recipients stay separate by user and by project on every relay.
  assert.deepEqual((await a.publish("other-project", ["remote"], "another")).routing, routed(0, 1))
  assert.deepEqual((await a.publish("last", ["bystander"])).routing, routed(1, 0))
  await until(() => bystander.received.length > 0, "last notification")
  assert.deepEqual(bystander.received, ["last"])
  assert.deepEqual(remote.received, ["first", "second"])
})

test("one relay without Redis keeps the same publication contract", async (t) => {
  const { relays: [relay], subscribe } = await startRelays(t, undefined, 1)
  const reader = await subscribe(relay.origin, "reader")
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await relay.publish("first", ["reader", "offline"])
    assert.equal(response.status, 200)
    assert.deepEqual(response.routing, routed(1, 1))
  }
  await relay.publish("second", ["reader"])
  await until(() => reader.received.includes("second"), "second notification")
  assert.deepEqual(reader.received, ["first", "second"])
})
