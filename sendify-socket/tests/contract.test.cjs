// The dashboard and SDK test suites read the same fixture, so a change on one side fails here or there.
const assert = require("node:assert/strict")
const { once } = require("node:events")
const { test } = require("node:test")
const { io } = require("socket.io-client")
const { createRelay } = require("../dist/relay")
const { within } = require("./fixtures/bounded.cjs")
const contract = require("./fixtures/contract.json")
const { sessionToken, startCompiledRelay, startConvexStub } = require("./fixtures/compiled-relay.cjs")

const signal = () => AbortSignal.timeout(5_000)

for (const [version, publication] of Object.entries(contract.publications)) {
  test(`the compiled relay accepts publication format ${version} and offers the documented event`, async () => {
    const convex = await startConvexStub()
    let relay
    let socket
    try {
      relay = await startCompiledRelay(convex.origin)
      const [reader] = publication.userIds
      socket = io(relay.origin, {
        auth: { recipientSession: sessionToken(publication.projectId, reader) }, reconnection: false, transports: ["websocket"],
      })
      await once(socket, "connect", { signal: signal() })
      const offered = once(socket, "new-notification", { signal: signal() })
      const response = await relay.publish(publication)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), contract.accepted)
      assert.deepEqual((await offered)[0], contract.event)
    } finally {
      socket?.disconnect()
      relay?.process.kill("SIGKILL")
      await convex.close()
    }
  })
}

test("the relay returns every documented error and no other", async () => {
  const publication = contract.publications["1"]
  let authorize
  const seen = []
  async function exercise(publicationBudget, run) {
    const relay = createRelay({
      publisherToken: "contract-publisher", publicationBudget,
      resolveRecipient: async () => null, authorizePublication: () => authorize(),
    })
    try {
      relay.server.listen(0, "127.0.0.1")
      await once(relay.server, "listening", { signal: signal() })
      const url = `http://127.0.0.1:${relay.server.address().port}/send-notification`
      await run(async (body, token = "contract-publisher") => {
        const response = await fetch(url, {
          method: "POST", signal: signal(),
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        })
        const { code, retryable, ...rest } = await response.json()
        if (!response.ok) {
          assert.deepEqual(Object.keys(rest).sort(), ["error", "requestId"])
          assert.equal(response.headers.has("Retry-After"), code === "RELAY_OVERLOADED")
          seen.push({ status: response.status, code, retryable })
        }
        return response.status
      })
    } finally {
      await relay.close()
    }
  }

  await exercise(undefined, async (publish) => {
    // A dispatcher released ahead of its relay gets this answer, and the outbox doesn't retry it.
    await publish({ ...publication, schemaVersion: 2 })
    await publish({ ...publication, content: "x".repeat(210_000) })
    await publish(publication, "another-publisher")
    authorize = async () => false
    await publish(publication)
  })
  await exercise({ publisherRequests: 1 }, async (publish) => {
    authorize = async () => { throw new Error("Synthetic Convex outage") }
    await publish(publication)
    await publish(publication)
  })
  await exercise({ concurrentPublications: 1, concurrentPerProject: 1 }, async (publish) => {
    let release
    let started
    const admitted = new Promise((resolve) => { started = resolve })
    authorize = () => new Promise((resolve) => { release = resolve; started() })
    const first = publish(publication)
    await within(admitted, "publication admission")
    await publish({ ...publication, projectId: "another-project" })
    release(true)
    assert.equal(await first, 200)
  })

  const byOutcome = (a, b) => a.status - b.status || a.code.localeCompare(b.code)
  assert.deepEqual(seen.sort(byOutcome), [...contract.errors].sort(byOutcome))
})
