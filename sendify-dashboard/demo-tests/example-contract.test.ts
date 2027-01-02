/// <reference types="vite/client" />

// The example app talks to an in-memory sandbox. This runs one exchange against that sandbox
// and against the real API routes, Convex functions, and relay, then compares the two.
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { fetchAction, fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { io, type Socket } from "socket.io-client"
import { afterEach, expect, it, vi } from "vitest"
import { createRelay } from "../../sendify-socket/src/relay"
import { projectId as sandboxProject, sendKey as sandboxKey } from "../../sendify-test/sandbox/config.mjs"
import { startSandbox } from "../../sendify-test/sandbox/server.mjs"
import * as dismissals from "../app/api/v1/delete-notifications/route"
import * as history from "../app/api/v1/get-notifications/route"
import * as sends from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: null }) }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const allowedOrigin = "http://localhost:3000"
const cleanups: (() => unknown)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

type Services = {
  api: string
  relay: string
  projectId: string
  sendKey: string
  openSession: (recipient: string) => Promise<string>
}

async function sandboxServices(): Promise<Services> {
  const sandbox = await startSandbox({ allowOrigin: allowedOrigin })
  cleanups.push(sandbox.close)
  return {
    api: sandbox.origin, relay: sandbox.origin, projectId: sandboxProject, sendKey: sandboxKey,
    async openSession(recipient) {
      const response = await fetch(`${sandbox.origin}/api/v1/recipient-session`, {
        method: "POST",
        headers: { "x-api-key": sandboxKey, "x-project-id": sandboxProject },
        body: JSON.stringify({ projectId: sandboxProject, developerUserId: recipient }),
      })
      return (await response.json()).recipientSession
    },
  }
}

async function realServices(): Promise<Services> {
  const publisherToken = "fixture-example-publisher-token"
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", publisherToken)
  vi.stubEnv("SENDIFY_EMBED_ORIGINS", allowedOrigin)
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "example-fixture-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Example", email: "example@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Example" })
  const { apiKey } = await owner.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })
  vi.mocked(fetchAction).mockImplementation((...[reference, args = {}]) => backend.action(reference, args))
  vi.mocked(fetchMutation).mockImplementation((...[reference, args = {}]) => backend.mutation(reference, args))

  const relay = createRelay({
    publisherToken,
    frontendOrigin: allowedOrigin,
    resolveRecipient: (recipientSessionToken) =>
      backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
    authorizePublication: (publication) =>
      backend.action(api.outbox.authorizePublication, { publisherToken, publication }),
  })
  relay.server.listen(0, "127.0.0.1")
  await once(relay.server, "listening")
  const relayUrl = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)

  const routes: Record<string, { POST: (request: NextRequest) => Promise<Response>; OPTIONS?: (request: Request) => Response }> = {
    "/api/v1/send-notifications": sends,
    "/api/v1/get-notifications": history,
    "/api/v1/delete-notifications": dismissals,
  }
  const gateway = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk)
    const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host}`)
    const route = routes[url.pathname]
    const headers = new Headers(Object.entries(incoming.headers).map(([name, value]): [string, string] => [name, String(value)]))
    const body = Buffer.concat(chunks).toString()
    const request = new NextRequest(url, { method: incoming.method, headers, ...(body ? { body } : {}) })
    const response = incoming.method === "OPTIONS" ? route.OPTIONS!(request) : await route.POST(request)
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text())
  })
  gateway.listen(0, "127.0.0.1")
  await once(gateway, "listening")
  cleanups.push(async () => {
    await backend.finishInProgressScheduledFunctions()
    gateway.close()
    gateway.closeAllConnections()
    await relay.close()
  })

  return {
    api: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, relay: relayUrl, projectId, sendKey: apiKey,
    async openSession(recipient) {
      const token = randomBytes(32).toString("base64url")
      const tokenDigest = createHash("sha256").update(token).digest("hex")
      await owner.mutation(api.recipientSession.createRecipientSession, { projectId, developerUserId: recipient, tokenDigest })
      return token
    },
  }
}

/** Records what the SDK reads from each answer, with generated IDs replaced by their order. */
async function exchange({ api, relay, projectId, sendKey, openSession }: Services) {
  const ids: string[] = []
  const label = (id: unknown) => {
    if (typeof id !== "string") return id
    if (!ids.includes(id)) ids.push(id)
    return `notification ${ids.indexOf(id) + 1}`
  }
  const post = async (path: string, headers: Record<string, string>, body?: unknown) => {
    const response = await fetch(`${api}/api/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  const send = async (content: string, key: string, credentials: Record<string, string> = {}) => {
    const { status, body } = await post("send-notifications",
      { "x-api-key": sendKey, "x-project-id": projectId, "Idempotency-Key": key, ...credentials },
      { projectId, userIds: ["reader"], content, buttonText: "Open", buttonUrl: "https://example.test/order" })
    return { status, success: body.success, code: body.code, delivery: body.delivery, id: label(body.notificationId) }
  }
  const connect = (auth: Record<string, string>, origin = allowedOrigin) => {
    const socket: Socket = io(relay, { auth, forceNew: true, reconnection: false, transports: ["websocket"], extraHeaders: { origin } })
    cleanups.push(() => socket.disconnect())
    return new Promise<{ socket: Socket; outcome: string }>((resolve) => {
      socket.once("connect", () => resolve({ socket, outcome: "connected" }))
      socket.once("connect_error", (error: Error & { data?: { code?: string } }) =>
        resolve({ socket, outcome: error.data?.code ?? "refused" }))
    })
  }

  const [reader, other] = [await openSession("reader"), await openSession("other")]
  const live: unknown[] = []
  const { socket, outcome } = await connect({ recipientSession: reader })
  socket.on("new-notification", ({ notificationId, content, buttonText, buttonUrl, timestamp }) =>
    live.push({ id: label(notificationId), content, buttonText, buttonUrl, timestamp: typeof timestamp }))
  const read = async (token: string, cursor?: string) => {
    const { status, body } = await post(`get-notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { Authorization: `Bearer ${token}` })
    return {
      next: body.nextCursor as string | undefined,
      page: {
        status,
        more: typeof body.nextCursor,
        rows: body.notifications?.map(({ _id, _creationTime, content, buttonText, buttonUrl }: Record<string, unknown>) =>
          ({ id: label(_id), content, buttonText, buttonUrl, created: typeof _creationTime })),
      },
    }
  }
  const dismiss = async (token: string, id: string) => {
    const { status, body } = await post("delete-notifications", { Authorization: `Bearer ${token}` }, { notificationId: id })
    return { status, success: body.success }
  }
  const preflight = async (origin: string) => {
    const response = await fetch(`${api}/api/v1/delete-notifications`, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
    })
    return { status: response.status, origin: response.headers.get("access-control-allow-origin") }
  }

  const transcript: Record<string, unknown> = {
    connected: outcome,
    withoutSession: (await connect({})).outcome,
    fromAnotherOrigin: (await connect({ recipientSession: reader }, "https://other.example.test")).outcome,
    preflight: await preflight(allowedOrigin),
    preflightFromAnotherOrigin: await preflight("https://other.example.test"),
    first: await send("First", "first"),
    repeated: await send("First", "first"),
    conflicting: await send("Changed", "first"),
    wrongKey: await send("First", "wrong-key", { "x-api-key": "not-the-key" }),
    tooLong: await send("x".repeat(281), "too-long"),
  }
  await vi.waitFor(() => expect(live).toHaveLength(1), 5_000)
  transcript.live = [...live]

  for (let index = 2; index <= 26; index++) {
    // The real API limits how many sends it accepts in a minute.
    if (index === 15) {
      await vi.waitFor(() => expect(live).toHaveLength(14), 5_000)
      vi.setSystemTime(Date.now() + 61_000)
    }
    expect(await send(`Number ${index}`, `send-${index}`), `send ${index}`).toMatchObject({ status: 200 })
  }
  await vi.waitFor(() => expect(live).toHaveLength(26), 10_000)
  const newest = await read(reader)
  transcript.newest = newest.page
  transcript.older = (await read(reader, newest.next)).page
  transcript.otherInbox = (await read(other)).page
  transcript.unknownSession = (await read("A".repeat(43))).page
  transcript.dismissedByAnother = await dismiss(other, ids[0])
  transcript.stillThere = (await read(reader, newest.next)).page
  transcript.dismissed = await dismiss(reader, ids[25])
  transcript.dismissedAgain = await dismiss(reader, ids[25])
  // With exactly one full page left, Convex may still offer a cursor to an empty one.
  await dismiss(reader, ids[24])
  transcript.remaining = (await read(reader)).page
  return transcript
}

it("gives the example the same answers from its sandbox as from the real API and relay", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const real = await exchange(await realServices())
  expect(real).toMatchObject({
    connected: "connected",
    first: { status: 200, success: true, id: "notification 1" },
    repeated: { status: 200, id: "notification 1" },
    live: [{ id: "notification 1", content: "First" }],
    older: { rows: [{ id: "notification 1" }] },
  })
  expect(await exchange(await sandboxServices())).toEqual(real)
}, 30_000)
