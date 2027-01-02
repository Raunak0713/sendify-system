// @vitest-environment node
/// <reference types="vite/client" />

import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { auth } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { expect, it, vi } from "vitest"
import { createRelay } from "../../sendify-socket/src/relay"
import { OPTIONS as preflightDismissal, POST as dismiss } from "../app/api/v1/delete-notifications/route"
import { OPTIONS as preflightHistory, POST as history } from "../app/api/v1/get-notifications/route"
import { POST as issue } from "../app/api/v1/recipient-session/route"
import { api, internal } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const browserPath = process.env.SENDIFY_TEST_CHROME
const consumerPath = process.env.SENDIFY_RECIPIENT_TEST_CONSUMER
const fixtureRecipient = "synthetic-recipient"
const fixtureSendKey = "synthetic-project-send-secret"
const fixturePublisherKey = "synthetic-service-publisher-secret"
const sessionMessage = "Your notification session is unavailable or expired."

async function until<T>(description: string, check: () => T | Promise<T>) {
  const deadline = Date.now() + 8_000
  do {
    const result = await check()
    if (result) return result
    await sleep(30)
  } while (Date.now() < deadline)
  throw new Error(`Timed out waiting for ${description}`)
}

async function listen(server: Server) {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

function fixtureServer(handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>) {
  return createServer((request, response) => {
    void handler(request, response).catch(() => {
      response.writeHead(500).end("Fixture request failed")
    })
  })
}

async function requestBody(request: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString()
}

async function forward(response: ServerResponse, result: Response) {
  response.writeHead(result.status, Object.fromEntries(result.headers))
  response.end(await result.text())
}

it.skipIf(!browserPath || !consumerPath)("runs the packed recipient feed in a separate browser host with real REST, persistence and relay", async () => {
  const consumer = consumerPath!
  const work = await mkdtemp(join(tmpdir(), "sendify-recipient-browser-"))
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "synthetic-browser-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Fixture", email: "fixture@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Primary project" })
  const { projectId: otherProject } = await owner.mutation(api.project.createProject, { name: "Other project" })
  await backend.run(({ db }) => db.patch(projectId, { APIKEY: fixtureSendKey }))

  async function seed(project: Id<"projects">, content: string) {
    return backend.run(async ({ db }) => {
      const existing = await db.query("members").filter((q) => q.eq(q.field("projectId"), project)).first()
      const memberId = existing?._id ?? await db.insert("members", { projectId: project, developerUserId: fixtureRecipient })
      const notificationId = await db.insert("notifications", { projectId: project, content })
      await db.insert("notificationMembers", { notificationId, memberId, projectId: project })
      return notificationId
    })
  }

  await seed(projectId, "Private primary history")
  await seed(otherProject, "Private other-project history")
  vi.mocked(auth).mockResolvedValue({
    userId: "synthetic-browser-owner",
    getToken: async () => "synthetic-owner-session",
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [ref, args = {}] = parameters
    return backend.action(ref, args)
  })
  vi.mocked(fetchMutation).mockImplementation((ref, args = {}, options?: { token?: string }) =>
    (options?.token === "synthetic-owner-session" ? owner : backend).mutation(ref, args),
  )

  const issuedTokens: string[] = []
  const browserRequests: { path: string; authorization?: string; cookie?: string; sendKey?: string | string[]; body: string }[] = []
  const preflights: { path: string; status: number; origin: string | null; credentials: string | null }[] = []
  let hostUrl = ""
  let dashboardUrl = ""
  let relayUrl = ""
  let expiredSessionIssued = false
  let bundle = ""

  const host = fixtureServer(async (req, res) => {
    const url = new URL(req.url ?? "/", hostUrl)
    if (url.pathname === "/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" }).end(bundle)
      return
    }
    if (url.pathname === "/session") {
      const shortSession = url.searchParams.get("mode") === "expire"
      if (shortSession && expiredSessionIssued) {
        res.writeHead(401).end()
        return
      }
      const result = await issue(new Request(`${dashboardUrl}/api/v1/recipient-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, developerUserId: fixtureRecipient }),
      }))
      const body = await result.json()
      if (result.ok) {
        issuedTokens.push(body.recipientSession)
        if (shortSession) {
          expiredSessionIssued = true
          body.expiresAt = Date.now() + 2500
          const digest = createHash("sha256").update(body.recipientSession).digest("hex")
          await backend.run(async ({ db }) => {
            const session = await db.query("recipientSessions")
              .withIndex("by_digest", (q) => q.eq("tokenDigest", digest)).unique()
            if (!session) throw new Error("Session fixture was not persisted")
            await db.patch(session._id, { expiresAt: body.expiresAt })
          })
        }
      }
      res.writeHead(result.status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body))
      return
    }
    res.writeHead(200, { "Content-Type": "text/html" }).end('<div id="root"></div><script src="/app.js" defer></script>')
  })
  const dashboard = fixtureServer(async (req, res) => {
    const path = req.url ?? "/"
    if (req.method === "OPTIONS") {
      const request = new NextRequest(`${dashboardUrl}${path}`, {
        method: "OPTIONS", headers: req.headers as Record<string, string>,
      })
      const result = (path.endsWith("/get-notifications") ? preflightHistory : preflightDismissal)(request)
      preflights.push({
        path,
        status: result.status,
        origin: result.headers.get("Access-Control-Allow-Origin"),
        credentials: result.headers.get("Access-Control-Allow-Credentials"),
      })
      await forward(res, result)
      return
    }
    const body = await requestBody(req)
    browserRequests.push({
      path, body, authorization: req.headers.authorization, cookie: req.headers.cookie, sendKey: req.headers["x-api-key"],
    })
    const request = new NextRequest(`${dashboardUrl}${path}`, {
      method: "POST", headers: req.headers as Record<string, string>, body: body || undefined,
    })
    await forward(res, await (path.endsWith("/get-notifications") ? history(request) : dismiss(request)))
  })

  const joined: string[] = []
  function joinedSocket(index: number) {
    const id = joined[index]
    if (!id) throw new Error("The fixture did not record the expected relay subscription")
    return id
  }
  let browser: ReturnType<typeof spawn> | undefined
  let debuggerSocket: WebSocket | undefined
  const entryDirectory = await mkdtemp(join(consumer, ".sendify-recipient-"))
  const entry = join(entryDirectory, "app.mjs")
  hostUrl = await listen(host)
  dashboardUrl = await listen(dashboard)
  const relay = createRelay({
    frontendOrigin: hostUrl,
    publisherToken: fixturePublisherKey,
    resolveRecipient: (recipientSessionToken) =>
      backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
    authorizePublication: (publication) =>
      backend.action(api.outbox.authorizePublication, { publisherToken: fixturePublisherKey, publication }),
  })
  relay.io.on("connection", (socket) => joined.push(socket.id))

  try {
    vi.stubEnv("SOCKET_PUBLISHER_TOKEN", fixturePublisherKey)
    vi.stubEnv("SENDIFY_EMBED_ORIGINS", hostUrl)
    relayUrl = await listen(relay.server)
    await writeFile(entry, `
      import { createElement } from "react"
      import { createRoot } from "react-dom/client"
      import { NotificationFeed } from "sendify"
      const root = createRoot(document.getElementById("root"))
      window.setFeedMode = (mode) => {
        const getRecipientSession = async () => {
          const r = await fetch("/session?mode=" + mode, { method: "POST", cache: "no-store" })
          return r.ok ? r.json() : null
        }
        root.render(createElement(NotificationFeed, {
          userId: ${JSON.stringify(fixtureRecipient)},
          baseUrl: ${JSON.stringify(dashboardUrl)},
          socketUrl: ${JSON.stringify(relayUrl)},
          getRecipientSession: mode === "missing" ? undefined : getRecipientSession,
        }))
      }
      window.setFeedMode(new URL(location.href).searchParams.get("mode"))
    `)
    const esbuild = fileURLToPath(new URL("../node_modules/.bin/esbuild", import.meta.url))
    bundle = execFileSync(esbuild, [entry, "--bundle", "--minify", "--platform=browser"], { encoding: "utf8" })
    expect(bundle.includes(fixtureSendKey)).toBe(false)
    expect(bundle.includes(fixturePublisherKey)).toBe(false)
    expect(bundle.includes("x-api-key")).toBe(false)

    browser = spawn(browserPath!, [
      "--headless=new", "--disable-gpu", "--disable-background-networking", "--disable-features=BackForwardCache",
      "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${work}`, "about:blank",
    ], { stdio: "ignore" })
    const debugPort = await until("the browser debugger", async () =>
      (await readFile(join(work, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n")[0])
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    debuggerSocket = new WebSocket(targets[0].webSocketDebuggerUrl)
    const debuggerReady = debuggerSocket
    await once(debuggerReady, "open")

    let nextId = 0
    function command(method: string, params: Record<string, unknown> = {}): Promise<{
      result?: { value?: unknown }; exceptionDetails?: unknown
    }> {
      const id = ++nextId
      return new Promise((resolve, reject) => {
        function receive(event: MessageEvent) {
          const payload = JSON.parse(event.data)
          if (payload.id !== id) return
          debuggerReady.removeEventListener("message", receive)
          if (payload.error) reject(new Error(payload.error.message))
          else resolve(payload.result)
        }
        debuggerReady.addEventListener("message", receive)
        debuggerReady.send(JSON.stringify({ id, method, params }))
      })
    }

    async function evaluate(expression: string) {
      const result = await command("Runtime.evaluate", { expression, returnByValue: true })
      if (result.exceptionDetails) throw new Error("Browser evaluation failed")
      return result.result?.value
    }

    async function open(mode: string) {
      await command("Page.navigate", { url: `${hostUrl}/?mode=${mode}` })
      await until("the requested host page", async () => (await evaluate("location.href")) === `${hostUrl}/?mode=${mode}`)
      await until("the feed button", () => evaluate(`Boolean(document.querySelector(':is(button,[role=button])[aria-label^="Notifications"]'))`))
      await evaluate(`document.querySelector(':is(button,[role=button])[aria-label^="Notifications"]').click()`)
    }

    const visible = (text: string) => evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`)
    async function publish(project: Id<"projects">, notificationId: Id<"notifications">, content: string) {
      const outboxId = await backend.run(({ db }) => db.insert("notificationOutbox", {
        projectId: project, notificationId, userIds: [fixtureRecipient], attempts: 0, nextAttemptAt: Date.now(),
      }))
      const claim = await backend.mutation(internal.outbox.claim, { outboxId })
      if (!claim) throw new Error("The fixture publication was not claimed")
      const response = await fetch(`${relayUrl}/send-notification`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixturePublisherKey}` },
        body: JSON.stringify({ ...claim.payload, content, outboxId, attempt: claim.attempt }),
      })
      expect(response.status).toBe(200)
      await backend.mutation(internal.outbox.complete, { outboxId, attempt: claim.attempt, published: true })
    }

    await open("initial")
    await until("authenticated history", () => visible("Private primary history"))
    await until("the first authorized relay subscription", () => joined.length === 1)
    expect(await visible("Private other-project history")).toBe(false)
    await evaluate(`document.querySelector('button[aria-label^="Dismiss notification"]').click()`)
    await until("the authenticated dismissal", () => visible("No notifications yet"))
    await open("reload")
    await until("dismissal still persisted after a page reload", () => visible("No notifications yet"))
    await until("the reloaded host's authorized relay subscription", () => joined.length === 2)
    expect(await visible("Private primary history")).toBe(false)

    const beforeReconnect = issuedTokens.length
    const connected = relay.io.sockets.sockets.get(joinedSocket(1))
    if (!connected) throw new Error("The reloaded host has no live transport")
    connected.conn.close()
    await until("a fresh session on relay reconnect", () => joined.length === 3 && issuedTokens.length > beforeReconnect)
    await until("reconnected history", () => visible("No notifications yet"))

    const accepted = await seed(projectId, "Live after reconnect")
    const isolated = await seed(otherProject, "Other project live")
    await publish(otherProject, isolated, "Other project live")
    await publish(projectId, accepted, "Live after reconnect")
    await until("live delivery after reconnect", () => visible("Live after reconnect"))
    expect(await visible("Other project live")).toBe(false)

    await evaluate('window.setFeedMode("missing")')
    await until("the missing session state", () => visible(sessionMessage))
    await until("the prior subscription to close", () => !relay.io.sockets.sockets.has(joinedSocket(2)))
    expect(await visible("Live after reconnect")).toBe(false)

    await evaluate('window.setFeedMode("expire")')
    await until("valid history before the session expires", () => visible("Live after reconnect"))
    await until("the short-lived session to subscribe", () => joined.length === 4)
    await until("the expired session state", () => visible(sessionMessage))
    await until("the expired subscription to close", () => !relay.io.sockets.sockets.has(joinedSocket(3)))
    expect(await visible("Live after reconnect")).toBe(false)

    await command("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    })
    const anchoredRows: Id<"notifications">[] = []
    for (let index = 0; index < 12; index++) {
      anchoredRows.push(await seed(projectId, `Anchor fixture ${index}`))
    }
    await evaluate('window.setFeedMode("initial")')
    await until("the populated feed and active subscription", async () =>
      joined.length === 5 && await visible("Anchor fixture 11"))
    const anchor = `document.querySelector('[data-sendify-row="${anchoredRows[5]}"]')`
    const scroller = `document.querySelector('[aria-label="Notifications list"]')`
    const offset = () => evaluate(`${anchor}.offsetTop - ${scroller}.scrollTop`)
    await evaluate(`${scroller}.scrollTop = ${anchor}.offsetTop - 20`)
    const priorOffset = await offset()
    expect(priorOffset).toBe(20)
    const inserted = await seed(projectId, "Inserted above the viewport")
    await publish(projectId, inserted, "Inserted above the viewport")
    await until("the newly inserted live row", () => visible("Inserted above the viewport"))
    expect(await offset()).toBe(priorOffset)

    for (const endpoint of ["get-notifications", "delete-notifications"]) {
      expect(preflights).toContainEqual({
        path: `/api/v1/${endpoint}`, status: 204, origin: hostUrl, credentials: null,
      })
    }
    expect(browserRequests.some(({ path }) => path.endsWith("/delete-notifications"))).toBe(true)
    for (const record of browserRequests) {
      expect(record.cookie).toBeUndefined()
      expect(record.sendKey).toBeUndefined()
      expect(issuedTokens.includes(record.authorization?.slice("Bearer ".length) ?? "")).toBe(true)
      if (record.path.endsWith("/get-notifications")) expect(record.body).toBe("")
      else expect(Object.keys(JSON.parse(record.body))).toEqual(["notificationId"])
    }
  } finally {
    debuggerSocket?.close()
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, "exit")
      browser.kill()
      await exited.catch(() => undefined)
    }
    await relay.io.close()
    host.close()
    dashboard.close()
    await rm(entryDirectory, { recursive: true, force: true })
    await rm(work, { recursive: true, force: true })
    vi.resetAllMocks()
    vi.unstubAllEnvs()
  }
}, 45_000)
