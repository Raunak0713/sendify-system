const assert = require("node:assert/strict")
const { spawn } = require("node:child_process")
const { once } = require("node:events")
const { createInterface } = require("node:readline")
const { test } = require("node:test")

test("the compiled relay boots and handles a request with synthetic configuration", async () => {
  const relay = spawn(process.execPath, [require.resolve("../dist/server")], {
    cwd: __dirname,
    env: {
      NODE_ENV: "test",
      CONVEX_URL: "http://127.0.0.1:3210",
      SOCKET_PUBLISHER_TOKEN: "synthetic-relay-publisher-token",
      FRONTEND_URL: "http://127.0.0.1:3000",
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let startupError = ""
  relay.stderr.setEncoding("utf8").on("data", (chunk) => { startupError += chunk })
  const closed = once(relay, "close")
  const lines = createInterface({ input: relay.stdout })
  const startupDeadline = setTimeout(() => relay.kill("SIGKILL"), 5_000)

  try {
    let port
    for await (const line of lines) {
      const match = /^Socket relay listening on port ([1-9][0-9]*)$/.exec(line)
      if (match) {
        port = Number(match[1])
        break
      }
    }
    clearTimeout(startupDeadline)
    assert.ok(port, `Compiled relay did not announce a listening port. ${startupError}`)

    const response = await fetch(`http://127.0.0.1:${port}/send-notification`, {
      method: "POST",
      signal: AbortSignal.timeout(2_000),
    })
    assert.equal(response.status, 401)
    assert.equal((await response.json()).code, "PUBLISHER_UNAUTHORIZED")
  } finally {
    clearTimeout(startupDeadline)
    relay.kill("SIGKILL")
    await closed
  }
})
