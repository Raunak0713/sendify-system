import { deepEqual, equal } from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { Sendify as EsmSender } from "sendify/server"

const { Sendify: CjsSender } = createRequire(import.meta.url)("sendify/server")
const acknowledgment = { success: true, notificationId: "fixture-id", delivery: "queued" }
const requests = []
const server = createServer(async (request, response) => {
  const body = []
  for await (const chunk of request) body.push(chunk)
  requests.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(body).toString() })
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(acknowledgment))
})

try {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  for (const [format, Sender] of [["esm", EsmSender], ["cjs", CjsSender]]) {
    const sender = new Sender("fixture-key", "fixture-project", { baseUrl, allowInsecureLoopback: true })
    const result = await sender.sendNotifications(["fixture-recipient"], "Runtime check", undefined, undefined, {
      idempotencyKey: format,
    })
    deepEqual(result, acknowledgment)
  }

  deepEqual(requests.map((request) => request.headers["idempotency-key"]), ["esm", "cjs"])
  for (const request of requests) {
    equal(request.method, "POST")
    equal(request.url, "/api/v1/send-notifications")
    equal(request.headers["x-api-key"], "fixture-key")
    equal(request.headers["x-project-id"], "fixture-project")
    deepEqual(JSON.parse(request.body), {
      userIds: ["fixture-recipient"],
      content: "Runtime check",
      projectId: "fixture-project",
    })
  }
  console.log(`Node ${process.version}: installed ESM and CommonJS Sendify requests passed with native fetch.`)
} finally {
  server.close()
}
