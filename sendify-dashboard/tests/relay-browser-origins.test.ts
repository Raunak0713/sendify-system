// @vitest-environment node

import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { createRelay } from "../../sendify-socket/src/relay"

const publisherToken = "fixture-publisher"
const recipientSession = "a".repeat(43)
const authorizePublication = async () => true
const browserPath = process.env.SENDIFY_TEST_CHROME

async function listen(server: Server) {
  server.listen(0, "127.0.0.1")
  await once(server, "listening", { signal: AbortSignal.timeout(3_000) })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

it("requires a valid explicit allowlist for a production relay", () => {
  const options = {
    publisherToken, requireBrowserOrigin: true, resolveRecipient: async () => null, authorizePublication,
  }
  expect(() => createRelay(options)).toThrow("FRONTEND_URL")
  for (const frontendOrigin of ["*", "https://fixture.test/path", "http://user@fixture.test", "https://fixture.test,"]) {
    expect(() => createRelay({ ...options, frontendOrigin })).toThrow("FRONTEND_URL")
  }
})

it("keeps publisher HTTP outside browser CORS and preserves originless relay clients", async () => {
  const allowedOrigin = "https://fixture.test"
  const relay = createRelay({
    publisherToken, frontendOrigin: allowedOrigin, resolveRecipient: async () => null, authorizePublication,
  })
  try {
    const relayUrl = await listen(relay.server)
    const deadline = AbortSignal.timeout(3_000)
    const polling = `${relayUrl}/socket.io/?EIO=4&transport=polling`
    const allowed = await fetch(polling, { headers: { Origin: allowedOrigin }, signal: deadline })
    expect(allowed.status).toBe(200)
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin)
    const denied = await fetch(polling, { headers: { Origin: "https://denied.test" }, signal: deadline })
    expect(denied.status).toBe(400)
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull()
    expect((await fetch(polling, { signal: deadline })).status).toBe(200)

    const publisherPreflight = await fetch(`${relayUrl}/send-notification`, {
      method: "OPTIONS",
      headers: {
        Origin: allowedOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
      signal: deadline,
    })
    expect(publisherPreflight.headers.get("Access-Control-Allow-Origin")).toBeNull()
    const publisherResponse = await fetch(`${relayUrl}/send-notification`, {
      method: "POST", headers: { Origin: allowedOrigin }, signal: deadline,
    })
    expect(publisherResponse.status).toBe(401)
    expect(publisherResponse.headers.get("Access-Control-Allow-Origin")).toBeNull()
  } finally {
    await relay.io.close()
  }
})

it.skipIf(!browserPath)("admits the configured browser origin on polling and WebSocket only with a valid recipient session", async () => {
  const paths = new Set<string>()
  let relayUrl = ""
  let deniedUrl = ""
  let complete!: () => void
  const reports = new Promise<void>((resolve) => { complete = resolve })
  const connectedTransports: string[] = []
  const host = (origin: "allowed" | "denied") => createServer((req, res) => {
    if (req.url?.startsWith("/result/")) {
      paths.add(`/${origin}${req.url}`)
      res.writeHead(204).end()
      if (paths.size === 6) complete()
      return
    }
    res.writeHead(200, { "Content-Type": "text/html" }).end(`
      <script src="${relayUrl}/socket.io/socket.io.js"></script>
      <script>
        for (const transport of ["polling", "websocket"]) {
          for (const hasSession of ${origin === "allowed" ? "[true, false]" : "[true]"}) {
            const socket = io(${JSON.stringify(relayUrl)}, {
              transports: [transport], forceNew: true, reconnection: false,
              auth: hasSession ? { recipientSession: ${JSON.stringify(recipientSession)} } : {},
            });
            function report(result) {
              socket.disconnect();
              fetch("/result/" + transport + "/" + hasSession + "/" + result);
            }
            socket.once("connect", () => report("connected"));
            socket.once("connect_error", (error) => report(error.data?.code ?? "transport-denied"));
          }
        }
      </script>
      ${origin === "allowed" ? `<iframe src="${deniedUrl}"></iframe>` : ""}
    `)
  })
  const servers = [host("allowed"), host("denied")] as const
  const [allowedUrl, unapprovedUrl] = await Promise.all([listen(servers[0]), listen(servers[1])])
  deniedUrl = unapprovedUrl
  const resolveRecipient = vi.fn(async (token: string) => token === recipientSession ? {
    projectId: "fixture-project", developerUserId: "fixture-recipient", expiresAt: Date.now() + 30_000,
  } : null)
  const relay = createRelay({
    publisherToken, frontendOrigin: `${allowedUrl}, https://example.test`, requireBrowserOrigin: true,
    resolveRecipient, authorizePublication,
  })
  relay.io.on("connection", (socket) => connectedTransports.push(socket.conn.transport.name))
  const profile = await mkdtemp(join(tmpdir(), "sendify-relay-origin-browser-"))
  let browser: ReturnType<typeof spawn> | undefined
  try {
    relayUrl = await listen(relay.server)
    // Network failures for the deliberately denied origin should arrive as connect_error.
    const chrome = spawn(browserPath!, [
      "--headless=new", "--disable-gpu", "--disable-background-networking",
      "--no-first-run", `--user-data-dir=${profile}`, allowedUrl,
    ], { stdio: "ignore" })
    browser = chrome
    const deadline = AbortSignal.timeout(10_000)
    await Promise.race([
      reports,
      once(chrome, "exit", { signal: deadline }).then(([code]) => {
        throw new Error(`Chrome exited before reporting browser results (${code})`)
      }),
    ])
    expect(paths).toEqual(new Set([
      "/allowed/result/polling/true/connected",
      "/allowed/result/websocket/true/connected",
      "/allowed/result/polling/false/RECIPIENT_SESSION_REQUIRED",
      "/allowed/result/websocket/false/RECIPIENT_SESSION_REQUIRED",
      "/denied/result/polling/true/transport-denied",
      "/denied/result/websocket/true/transport-denied",
    ]))
    expect(connectedTransports.sort()).toEqual(["polling", "websocket"])
    expect(resolveRecipient.mock.calls).toEqual([[recipientSession], [recipientSession]])
  } finally {
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, "exit")
      browser.kill()
      await exited
    }
    await relay.io.close()
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
    await rm(profile, { recursive: true, force: true })
  }
}, 20_000)
