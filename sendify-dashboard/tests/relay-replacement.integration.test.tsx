/// <reference types="vite/client" />

import { spawn, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { resolve } from "node:path"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { POST as sendNotification } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const relayDirectory = resolve(__dirname, "../../sendify-socket")
const publisherToken = "relay-replacement-publisher"
const serviceKey = "relay-replacement-send-key"
const recipient = "relay-replacement-recipient"

// The drill in sendify-socket/RUNBOOK.md: a relay host disappears and a new one takes its address.
it("replaces a killed relay without losing accepted notifications", async () => {
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", publisherToken)
  const backend = convexTest(schema, modules)
  const relays: ChildProcess[] = []
  let feed: ReturnType<typeof render> | undefined

  // Serves the two Convex actions that the relay process calls over HTTP.
  const convex = createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    const { path, args } = JSON.parse(body)
    const value = path === "outbox:authorizePublication"
      ? await backend.action(api.outbox.authorizePublication, args)
      : await backend.action(api.notification.resolveRelayRecipientSession, args)
    response.setHeader("Content-Type", "application/json")
    response.end(JSON.stringify({ status: "success", value }))
  })
  convex.listen(0, "127.0.0.1")
  await once(convex, "listening")
  const convexUrl = `http://127.0.0.1:${(convex.address() as AddressInfo).port}`

  async function startRelay(port = 0) {
    const relay = spawn(process.execPath, ["--require", "ts-node/register/transpile-only", "src/server.ts"], {
      cwd: relayDirectory,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", CONVEX_URL: convexUrl, SOCKET_PUBLISHER_TOKEN: publisherToken,
        FRONTEND_URL: window.location.origin, PORT: String(port),
      },
      stdio: ["ignore", "pipe", "inherit"],
    })
    relays.push(relay)
    const listeningPort = await new Promise<number>((resolvePort, reject) => {
      let output = ""
      relay.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk
        const listening = /listening on port (\d+)/.exec(output)
        if (listening) resolvePort(Number(listening[1]))
      })
      relay.once("exit", () => reject(new Error(`The relay did not start. ${output}`)))
    })
    return { relay, port: listeningPort }
  }

  try {
    const owner = backend.withIdentity({ subject: "relay-replacement-owner" })
    await owner.mutation(api.owner.createOwner, { name: "Drill", email: "drill@example.test", profileImg: "" })
    const { projectId } = await owner.mutation(api.project.createProject, { name: "Relay replacement" })
    await backend.run(({ db }) => db.patch(projectId, { APIKEY: serviceKey }))
    vi.mocked(fetchAction).mockImplementation((...parameters) => {
      const [reference, args = {}] = parameters
      return backend.action(reference, args)
    })

    const first = await startRelay()
    const relayUrl = `http://127.0.0.1:${first.port}`
    vi.stubEnv("SOCKET_SERVER_URL", relayUrl)

    let sessions = 0
    const getRecipientSession = async () => {
      const recipientSession = Buffer.alloc(32, ++sessions).toString("base64url")
      const expiresAt = await owner.mutation(api.recipientSession.createRecipientSession, {
        projectId, developerUserId: recipient, tokenDigest: createHash("sha256").update(recipientSession).digest("hex"),
      })
      return expiresAt === null ? null : { recipientSession, expiresAt }
    }
    const fetchNetwork = globalThis.fetch
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      // JSDOM's AbortSignal belongs to a different realm than Node's Fetch API.
      const { signal: _signal, ...options } = init ?? {}
      if (new URL(url).pathname === "/api/v1/get-notifications") return readHistory(new Request(url, options))
      return fetchNetwork(input, options)
    })

    async function accept(content: string) {
      const response = await sendNotification(new NextRequest(`${relayUrl}/api/v1/send-notifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": serviceKey, "X-Project-ID": projectId },
        body: JSON.stringify({ projectId, userIds: [recipient], content }),
      }))
      expect(response.status).toBe(200)
      return (await response.json()).notificationId as string
    }
    const stored = () => backend.run(async ({ db }) => ({
      notifications: await db.query("notifications").collect(),
      dispatches: await db.query("notificationOutbox").collect(),
    }))

    feed = render(<NotificationFeed
      userId={recipient}
      projectId={projectId}
      getRecipientSession={getRecipientSession}
      baseUrl={relayUrl}
      socketUrl={relayUrl}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const panel = within(feed.container)
    await panel.findByText("Live updates on", {}, { timeout: 5_000 })
    await act(() => accept("Before the outage"))
    await panel.findByText("Before the outage", {}, { timeout: 5_000 })
    await waitFor(async () => expect((await stored()).dispatches[0]?.publishedAt).toBeDefined())
    const before = await stored()

    const killedAt = performance.now()
    first.relay.kill("SIGKILL")
    await waitFor(() => {
      expect(panel.getByRole("status", { name: "Live notification connection" }))
        .toHaveTextContent("Live updates temporarily offline")
    }, { timeout: 5_000 })
    const missedId = await accept("Accepted during the outage")
    await waitFor(async () => {
      const dispatch = (await stored()).dispatches.find(({ notificationId }) => notificationId === missedId)
      expect(dispatch?.attempts).toBeGreaterThanOrEqual(1)
      expect(dispatch?.publishedAt).toBeUndefined()
    })
    const during = await stored()
    expect(during.notifications).toHaveLength(2)
    expect(during.notifications[0]).toEqual(before.notifications[0])

    const replacement = await startRelay(first.port)
    const readyAt = performance.now()
    await panel.findByText("Live updates on", {}, { timeout: 15_000 })
    await panel.findByText("Accepted during the outage", {}, { timeout: 5_000 })
    const recoveredAt = performance.now()

    // The outbox finishes its own retry against the new relay, without a second copy in the feed.
    await waitFor(async () => {
      const dispatch = (await stored()).dispatches.find(({ notificationId }) => notificationId === missedId)
      expect(dispatch?.publishedAt).toBeDefined()
    }, { timeout: 15_000 })
    await act(() => accept("After the replacement"))
    await panel.findByText("After the replacement", {}, { timeout: 5_000 })
    for (const content of ["Before the outage", "Accepted during the outage", "After the replacement"]) {
      expect(panel.getAllByText(content)).toHaveLength(1)
    }
    const after = await stored()
    expect(after.notifications.slice(0, 2)).toEqual(during.notifications)
    expect(after.notifications).toHaveLength(3)
    expect(replacement.relay.exitCode).toBeNull()

    console.warn(`Relay replacement drill: feed recovered ${Math.round(recoveredAt - readyAt)} ms after the new relay ` +
      `was listening, and ${Math.round(recoveredAt - killedAt)} ms after the old one was killed`)
  } finally {
    feed?.unmount()
    for (const relay of relays) relay.kill("SIGKILL")
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    convex.closeAllConnections()
    convex.close()
  }
}, 50_000)
