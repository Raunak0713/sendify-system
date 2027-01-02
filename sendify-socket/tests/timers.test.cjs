// Every deadline here runs on a controlled clock. Nothing in this file waits for real time.
const assert = require("node:assert/strict")
const { test } = require("node:test")
const { createActiveWork } = require("../dist/active-work")
const { createPublicationBudget } = require("../dist/publication-budget")
const { watchSession } = require("../dist/session")
const { until, within } = require("./fixtures/bounded.cjs")

const settle = () => new Promise(setImmediate)
const scope = { projectId: "project", developerUserId: "reader", expiresAt: 75_000 }

function watch(t, resolve) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 })
  const calls = []
  let checks = 0
  const stop = watchSession({
    scope,
    resolve: async () => { checks++; return resolve(checks) },
    onEnded: () => calls.push(`ended at ${Date.now()}`),
    onUnavailable: () => calls.push(`unavailable at ${Date.now()}`),
  })
  return {
    calls,
    stop,
    checks: () => checks,
    async advance(ms) {
      t.mock.timers.tick(ms)
      await settle()
    },
  }
}

test("a session is rechecked every 30 seconds and ends exactly at its expiry", async (t) => {
  const session = watch(t, () => scope)
  await session.advance(29_999)
  assert.equal(session.checks(), 0)
  await session.advance(1)
  assert.equal(session.checks(), 1)
  await session.advance(30_000)
  assert.equal(session.checks(), 2)
  await session.advance(14_999)
  assert.deepEqual(session.calls, [])
  await session.advance(1)
  assert.deepEqual(session.calls, ["ended at 75000"])
  await session.advance(600_000)
  assert.equal(session.checks(), 2)
  assert.equal(session.calls.length, 1)
})

test("a revoked, changed, or unreadable session closes at the next check", async (t) => {
  for (const [name, result, expected] of [
    ["revoked", () => null, "ended at 30000"],
    ["moved to another recipient", () => ({ ...scope, developerUserId: "another" }), "ended at 30000"],
    ["moved to another project", () => ({ ...scope, projectId: "another" }), "ended at 30000"],
    ["reissued", () => ({ ...scope, expiresAt: scope.expiresAt + 1 }), "ended at 30000"],
    ["unreadable", () => { throw new Error("Synthetic Convex outage") }, "unavailable at 30000"],
  ]) {
    await t.test(name, async (t) => {
      const session = watch(t, result)
      await session.advance(30_000)
      await session.advance(600_000)
      assert.deepEqual(session.calls, [expected])
      assert.equal(session.checks(), 1)
    })
  }
})

test("a closed connection ignores a check that was already running", async (t) => {
  let finish
  const session = watch(t, () => new Promise((resolve) => { finish = resolve }))
  await session.advance(30_000)
  session.stop()
  finish(null)
  await session.advance(600_000)
  assert.deepEqual(session.calls, [])
  assert.equal(session.checks(), 1)
})

test("shutdown waits for admitted work, and no longer than its deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const work = createActiveWork()
  let idle = 0
  await work.idle(5_000)

  work.started()
  work.started()
  work.idle(5_000).then(() => idle++)
  work.finished()
  await settle()
  assert.equal(idle, 0)
  work.finished()
  await settle()
  assert.equal(idle, 1)

  work.started()
  work.idle(5_000).then(() => idle++)
  t.mock.timers.tick(4_999)
  await settle()
  assert.equal(idle, 1)
  t.mock.timers.tick(1)
  await settle()
  assert.equal(idle, 2)
})

test("a refused publisher is told how long until the budget window ends", (t) => {
  let now = 1_000
  t.mock.method(performance, "now", () => now)
  const budget = createPublicationBudget({ publisherRequests: 1, windowMs: 10_000 })
  assert.equal(budget.admitPublisher(), null)
  assert.equal(budget.admitPublisher(), 10)
  now += 9_999
  assert.equal(budget.admitPublisher(), 1)
  now += 1
  assert.equal(budget.admitPublisher(), null)
})

test("a stuck wait fails at its bound and names the stage", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const stuck = assert.rejects(within(new Promise(() => {}), "recipient connection"), /^Error: Timed out: recipient connection$/)
  t.mock.timers.tick(5_000)
  await stuck
  t.mock.timers.reset()
  await assert.rejects(until(() => false, "readiness drop", 0), /^Error: Timed out: readiness drop$/)
})
