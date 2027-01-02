const { spawn } = require("node:child_process")
const { once } = require("node:events")
const { createServer } = require("node:http")

const publisherToken = "synthetic-relay-publisher-token"

// Stands in for the two Convex actions that the compiled relay calls.
async function startConvexStub({ authorize = async () => true } = {}) {
  const publications = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    const { path, args } = JSON.parse(body)
    let value = null
    if (path === "notification:resolveRelayRecipientSession") {
      // Fixture session tokens encode their recipient, padded to the token length.
      const [projectId, developerUserId] = args.recipientSessionToken.split("_")
      value = { projectId, developerUserId, expiresAt: Date.now() + 60_000 }
    } else if (path === "outbox:authorizePublication") {
      publications.push(args.publication)
      value = args.publisherToken === publisherToken && await authorize(args.publication)
    }
    res.setHeader("Content-Type", "application/json")
    res.end(JSON.stringify({ status: "success", value }))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    publications,
    async close() {
      server.closeAllConnections()
      server.close()
      await once(server, "close")
    },
  }
}

function sessionToken(projectId, developerUserId) {
  return `${projectId}_${developerUserId}_`.padEnd(43, "x")
}

async function startCompiledRelay(convexOrigin, nodeArgs = [], entry = require.resolve("../../dist/server"), env = {}) {
  const relay = spawn(process.execPath, [...nodeArgs, entry], {
    cwd: __dirname,
    env: {
      NODE_ENV: "test",
      CONVEX_URL: convexOrigin,
      SOCKET_PUBLISHER_TOKEN: publisherToken,
      FRONTEND_URL: "http://127.0.0.1:3000",
      PORT: "0",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  })
  let output = ""
  const exited = once(relay, "close").then(([code, signal]) => ({ code, signal }))
  const port = await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      relay.kill("SIGKILL")
      reject(new Error(`Compiled relay did not announce a listening port. ${output}`))
    }, 5_000)
    const read = (chunk) => {
      output += chunk
      const match = /^Socket relay listening on port ([1-9][0-9]*)$/m.exec(output)
      if (!match) return
      clearTimeout(deadline)
      resolve(Number(match[1]))
    }
    relay.stdout.setEncoding("utf8").on("data", read)
    relay.stderr.setEncoding("utf8").on("data", read)
    relay.once("exit", () => {
      clearTimeout(deadline)
      reject(new Error(`Compiled relay exited during startup. ${output}`))
    })
  })
  const origin = `http://127.0.0.1:${port}`

  function publish(publication, { token = publisherToken, requestId } = {}) {
    return fetch(`${origin}/send-notification`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(requestId ? { "X-Request-Id": requestId } : {}),
      },
      body: JSON.stringify(publication),
    })
  }

  return { process: relay, origin, publish, exited, output: () => output }
}

module.exports = { sessionToken, startCompiledRelay, startConvexStub }
