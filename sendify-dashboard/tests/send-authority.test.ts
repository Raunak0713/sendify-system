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
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { POST } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const userId = "synthetic-shared-recipient"
const key = "fixture-project-send-key"
const otherKey = "fixture-other-project-send-key"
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

it("accepts scoped SDK and owner sends and isolates live delivery and history across projects", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "send-fixture-owner" })
  const otherOwner = t.withIdentity({ subject: "send-fixture-other" })
  const profile = { name: "Send fixture", email: "send@example.test", profileImg: "" }
  const ownerId = await owner.mutation(api.owner.createOwner, profile)
  await otherOwner.mutation(api.owner.createOwner, profile)
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Target" })
  const { projectId: otherProject } = await otherOwner.mutation(api.project.createProject, { name: "Other" })
  await t.run(async ({ db }) => {
    await db.patch(projectId, { APIKEY: key })
    await db.patch(otherProject, { APIKEY: otherKey })
  })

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
    const secondTab = connectRecipient(relayAddress, recipientToken)
    const otherRecipient = connectRecipient(relayAddress, otherToken)
    sockets.push(recipient.socket, secondTab.socket, otherRecipient.socket)
    await Promise.all([recipient.connected, secondTab.connected, otherRecipient.connected])
    const recipientDelivery = vi.fn()
    const secondTabDelivery = vi.fn()
    const otherDelivery = vi.fn()
    recipient.socket.on("new-notification", recipientDelivery)
    secondTab.socket.on("new-notification", secondTabDelivery)
    otherRecipient.socket.on("new-notification", otherDelivery)

    const externalSDK = process.env.SENDIFY_TEST_PACKAGE
      ? (createRequire(import.meta.url)(process.env.SENDIFY_TEST_PACKAGE) as { Sendify: typeof SourceSDK }).Sendify
      : SourceSDK
    const sdk = new externalSDK(key, projectId, { baseUrl: host, allowInsecureLoopback: true })
    const sdkDelivery = nextDelivery(recipient.socket)
    const sdkSecondTabDelivery = nextDelivery(secondTab.socket)
    const sendOptions = { idempotencyKey: "external-fixture-intent" }
    const sent = await sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions)
    expect(sent).toMatchObject({ success: true, projectId, delivery: "queued" })
    await expect(
      sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions),
    ).resolves.toMatchObject({ notificationId: sent.notificationId })
    await expect(
      sdk.sendNotifications([userId], "Changed payload", undefined, undefined, sendOptions),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409, outcome: "not_sent" })
    expect(auth).not.toHaveBeenCalled()
    async function persistedDelivery(notificationId: string | undefined, content: string) {
      if (!notificationId) throw new Error("Expected an accepted notification ID")
      const persisted = await t.run(({ db }) => db.get(notificationId as Id<"notifications">))
      if (!persisted) throw new Error("Expected a persisted notification")
      return { notificationId, content, timestamp: persisted._creationTime }
    }
    const expectedSdkDelivery = await persistedDelivery(sent.notificationId, "External SDK fixture")
    await expect(sdkDelivery).resolves.toEqual(expectedSdkDelivery)
    await expect(sdkSecondTabDelivery).resolves.toEqual(expectedSdkDelivery)

    const wrongProjectSDK = new externalSDK(key, otherProject, { baseUrl: host, allowInsecureLoopback: true })
    await expect(wrongProjectSDK.sendNotifications([userId], "Wrong scope"))
      .rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401, outcome: "not_sent" })
    const ownerSend = { projectId, userIds: [userId], content: "Blocked fixture" }
    await expect(t.action(api.notification.sendNotifications, ownerSend)).resolves.toEqual({ error: "UNAUTHORIZED" })
    await expect(otherOwner.action(api.notification.sendNotifications, ownerSend)).resolves.toEqual({ error: "UNAUTHORIZED" })
    vi.mocked(auth).mockResolvedValue({
      userId: "send-fixture-owner",
      getToken: async () => "fixture-clerk-token",
    } as Awaited<ReturnType<typeof auth>>)
    const dashboardDelivery = nextDelivery(recipient.socket)
    const dashboardSecondTabDelivery = nextDelivery(secondTab.socket)
    const dashboard = await POST(new NextRequest(`${host}/api/v1/send-notifications`, {
      method: "POST",
      body: JSON.stringify({ projectId, userIds: [userId], content: "Verified dashboard fixture" }),
    }))
    expect(dashboard.status).toBe(200)
    const dashboardResult = await dashboard.json()
    const expectedDashboardDelivery = await persistedDelivery(dashboardResult.notificationId, "Verified dashboard fixture")
    await expect(dashboardDelivery).resolves.toEqual(expectedDashboardDelivery)
    await expect(dashboardSecondTabDelivery).resolves.toEqual(expectedDashboardDelivery)

    const otherSDK = new externalSDK(otherKey, otherProject, { baseUrl: host, allowInsecureLoopback: true })
    const otherSdkDelivery = nextDelivery(otherRecipient.socket)
    const otherSent = await otherSDK.sendNotifications([userId], "Other project fixture")
    const expectedOtherDelivery = await persistedDelivery(otherSent.notificationId, "Other project fixture")
    await expect(otherSdkDelivery).resolves.toEqual(expectedOtherDelivery)

    // Drain earlier packets on all three connections before asserting absence of crossover.
    const drained = sockets.map((socket) =>
      new Promise<void>((resolve) => socket.once("fixture-delivery-barrier", resolve)),
    )
    relay.io.emit("fixture-delivery-barrier")
    await Promise.all(drained)
    const expectedPrimaryDeliveries = [
      [expectedSdkDelivery],
      [expectedDashboardDelivery],
    ]
    expect(recipientDelivery.mock.calls).toEqual(expectedPrimaryDeliveries)
    expect(secondTabDelivery.mock.calls).toEqual(expectedPrimaryDeliveries)
    expect(otherDelivery.mock.calls).toEqual([[expectedOtherDelivery]])

    async function historyIds(token: string) {
      const response = await readHistory(new Request(`${host}/api/v1/get-notifications`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` },
      }))
      expect(response.status).toBe(200)
      const { notifications } = await response.json()
      return notifications.map(({ _id }: { _id: string }) => _id).sort()
    }
    await expect(historyIds(recipientToken)).resolves.toEqual([sent.notificationId, dashboardResult.notificationId].sort())
    await expect(historyIds(otherToken)).resolves.toEqual([otherSent.notificationId])

    await t.run(async (ctx) => {
      const saved = await ctx.db.query("notifications").collect()
      expect(saved.map((row) => [row._id, row.projectId])).toEqual([
        [sent.notificationId, projectId],
        [dashboardResult.notificationId, projectId],
        [otherSent.notificationId, otherProject],
      ])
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
      expect(outbox).toHaveLength(3)
      for (const entry of outbox) {
        expect(entry.publishedAt).toBeTypeOf("number")
        expect(entry).not.toHaveProperty("userIds")
      }
    })
    await expect(
      sdk.sendNotifications([userId], "External SDK fixture", undefined, undefined, sendOptions),
    ).resolves.toMatchObject({ notificationId: sent.notificationId })

    await owner.mutation(api.project.deleteProject, { id: projectId })
    await expect(t.run((ctx) => ctx.db.query("notificationOutbox").collect())).resolves.toEqual([
      expect.objectContaining({ notificationId: otherSent.notificationId, projectId: otherProject }),
    ])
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
