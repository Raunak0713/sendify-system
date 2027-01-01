const assert = require("node:assert/strict")
const { Server } = require("node:net")

const listen = Server.prototype.listen
Server.prototype.listen = () => assert.fail("Importing the relay opened a listener")
const { createRelay } = require("../../dist/relay")
Server.prototype.listen = listen
assert.equal(require.cache[require.resolve("dotenv")], undefined)

async function exerciseFactory() {
  const relays = ["first", "second"].map((suffix) => createRelay({
    publisherToken: `synthetic-publisher-${suffix}`,
    resolveRecipient: async () => null,
    authorizePublication: async () => false,
  }))
  const closed = new Set()
  for (const relay of relays) relay.server.once("close", () => closed.add(relay))

  const start = ({ server }) => new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })

  try {
    await Promise.all(relays.map(start))
    const ports = relays.map(({ server }) => server.address().port)
    assert.ok(ports.every((port) => port > 0))
    assert.notEqual(...ports)
  } finally {
    await Promise.all(relays.map((relay) => {
      const closing = relay.close()
      assert.equal(relay.close(), closing)
      return closing
    }))
  }

  assert.deepEqual(closed, new Set(relays))
  assert.ok(relays.every(({ server }) => server.address() === null))
  console.log("Both relay fixtures closed")
}

exerciseFactory().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
