// @vitest-environment node
/// <reference types="vite/client" />
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import type { AddressInfo } from "node:net"
import { auth } from "@clerk/nextjs/server"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { io as connect, type Socket } from "socket.io-client"
import { afterEach, expect, it, vi } from "vitest"
import { Sendify as SourceSDK } from "../../sendify/src/Sendify"
import { createRelay } from "../../sendify-socket/src/relay"
import { POST } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const userId = "synthetic-shared-recipient"
const key = "fixture-project-send-key"
const publisherToken = "fixture-publisher-token"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function connectRecipient(address: string, recipientSession: string) {
  const socket = connect(address, { forceNew: true, reconnection: false, auth: { recipientSession } })
  return {
    socket,
    connected: new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve)
      socket.once("connect_error", reject)
    }),
  }
}

function nextDelivery(socket: Socket) {
  return new Promise<{ notificationId: string; content: string }>((resolve) => {
    socket.once("new-notification", resolve)
  })
}

it("accepts a scoped external SDK send and a verified owner send, with matching stored IDs and live tenant scope", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "send-fixture-owner" })
  const otherOwner = t.withIdentity({ subject: "send-fixture-other" })
  const profile = { name: "Send fixture", email: "send@example.test", profileImg: "" }
  const ownerId = await owner.mutation(api.owner.createOwner, profile)
  await otherOwner.mutation(api.owner.createOwner, profile)
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Target" })
  const { projectId: otherProject } = await otherOwner.mutation(api.project.createProject, { name: "Other" })
  await t.run((ctx) => ctx.db.patch(projectId, { APIKEY: key }))

  const recipientToken = Buffer.alloc(32, 11).toString("base64url")
  const otherToken = Buffer.alloc(32, 12).toString("base64url")
  const createSession = (actor: typeof owner, project: typeof projectId, token: string) =>
    actor.mutation(api.recipientSession.createRecipientSession, {
      projectId: project,
      developerUserId: userId,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
    })
  await createSession(owner, projectId, recipientToken)
  await createSession(otherOwner, otherProject, otherToken)

  const relay = createRelay({
    publisherToken,
    frontendOrigin: "*",
    authorizePublication: (publication) =>
      t.action(api.outbox.authorizePublication, { publisherToken, publication }),
    resolveRecipient: (recipientSessionToken) =>
      t.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
  })

  const sockets: Socket[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      relay.server.once("error", reject)
      relay.server.listen(0, "127.0.0.1", resolve)
    })

    const relayAddress = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    const host = "https://send-fixture.example.test"
    const realFetch = globalThis.fetch
    vi.stubEnv("SOCKET_SERVER_URL", relayAddress)
    vi.stubEnv("SOCKET_PUBLISHER_TOKEN", publisherToken)
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url === `${host}/api/v1/send-notifications`) return POST(new NextRequest(url, { ...init, signal: init.signal ?? undefined }))
      return realFetch(url, init)
    })
    vi.mocked(fetchAction).mockImplementation((reference, args = {}, options?: { token?: string }) =>
      (options?.token === "fixture-clerk-token" ? owner : t).action(reference, args),
    )

    const recipient = connectRecipient(relayAddress, recipientToken)
    const otherRecipient = connectRecipient(relayAddress, otherToken)
    sockets.push(recipient.socket, otherRecipient.socket)
    await Promise.all([recipient.connected, otherRecipient.connected])
    const otherDelivery = vi.fn()
    otherRecipient.socket.on("new-notification", otherDelivery)

    const externalSDK = process.env.SENDIFY_TEST_PACKAGE
      ? (createRequire(import.meta.url)(process.env.SENDIFY_TEST_PACKAGE) as { Sendify: typeof SourceSDK }).Sendify
      : SourceSDK
    const sdk = new externalSDK(key, projectId, { baseUrl: host })
    const sdkDelivery = nextDelivery(recipient.socket)
    const sendOptions = { idempotencyKey: "external-fixture-intent" }
    const sent = await sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions)
    expect(sent).toMatchObject({ success: true, projectId, delivery: "queued" })
    await expect(
      sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions),
    ).resolves.toMatchObject({ notificationId: sent.notificationId })
    await expect(
      sdk.sendNotifications([userId], "Changed payload", undefined, undefined, sendOptions),
    ).rejects.toThrow(/409/)
    expect(auth).not.toHaveBeenCalled()
    await expect(sdkDelivery).resolves.toEqual({
      notificationId: sent.notificationId, content: "External SDK fixture",
    })

    const wrongProjectSDK = new externalSDK(key, otherProject, { baseUrl: host })
    await expect(wrongProjectSDK.sendNotifications([userId], "Wrong scope")).rejects.toThrow(/401/)
    const ownerSend = { projectId, userIds: [userId], content: "Blocked fixture" }
    await expect(t.action(api.notification.sendNotifications, ownerSend)).resolves.toEqual({ error: "UNAUTHORIZED" })
    await expect(otherOwner.action(api.notification.sendNotifications, ownerSend)).resolves.toEqual({ error: "UNAUTHORIZED" })
    vi.mocked(auth).mockResolvedValue({
      userId: "send-fixture-owner",
      getToken: async () => "fixture-clerk-token",
    } as Awaited<ReturnType<typeof auth>>)
    const dashboardDelivery = nextDelivery(recipient.socket)
    const dashboard = await POST(new NextRequest(`${host}/api/v1/send-notifications`, {
      method: "POST",
      body: JSON.stringify({ projectId, userIds: [userId], content: "Verified dashboard fixture" }),
    }))
    expect(dashboard.status).toBe(200)
    const dashboardResult = await dashboard.json()
    await expect(dashboardDelivery).resolves.toEqual({
      notificationId: dashboardResult.notificationId, content: "Verified dashboard fixture",
    })
    expect(otherDelivery).not.toHaveBeenCalled()

    await t.run(async (ctx) => {
      const saved = await ctx.db.query("notifications").collect()
      expect(saved.map((row) => row._id)).toEqual([sent.notificationId, dashboardResult.notificationId])
      expect(saved.every((row) => row.projectId === projectId)).toBe(true)
      expect((await ctx.db.get(ownerId))?.notificationSent).toBe(2)
    })

    const noPublisher = await realFetch(`${relayAddress}/send-notification`, { method: "POST" })
    expect(noPublisher.status).toBe(401)

    const unsigned = connectRecipient(relayAddress, "")
    sockets.push(unsigned.socket)
    await expect(unsigned.connected).rejects.toThrow("Unauthorized")

    await t.finishInProgressScheduledFunctions()
    await t.run(async (ctx) => {
      const outbox = await ctx.db.query("notificationOutbox").collect()
      expect(outbox).toHaveLength(2)
      for (const entry of outbox) {
        expect(entry.publishedAt).toBeTypeOf("number")
        expect(entry).not.toHaveProperty("userIds")
      }
    })
    await expect(
      sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions),
    ).resolves.toMatchObject({ notificationId: sent.notificationId })

    await owner.mutation(api.project.deleteProject, { id: projectId })
    await expect(t.run((ctx) => ctx.db.query("notificationOutbox").collect())).resolves.toEqual([])
  } finally {
    for (const socket of sockets) socket.disconnect()
    await relay.io.close()
  }
}, 15_000)

it("shows the newest authorized playground notifications after ten earlier sends", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "preview-fixture-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Preview fixture", email: "preview@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Preview" })
  await t.run(async (ctx) => {
    const memberId = await ctx.db.insert("members", { projectId, developerUserId: userId })
    for (let i = 0; i < 11; i++) {
      const notificationId = await ctx.db.insert("notifications", { projectId, content: `Preview ${i}` })
      await ctx.db.insert("notificationMembers", { notificationId, memberId, projectId })
    }
  })

  const args = { projectId, developerUserId: userId }
  const preview = await owner.query(api.notification.getPlaygroundNotifications, args)
  expect(preview.map(({ content }) => content)).toEqual(Array.from({ length: 10 }, (_, i) => `Preview ${10 - i}`))
  await expect(t.query(api.notification.getPlaygroundNotifications, args)).resolves.toEqual([])
})
