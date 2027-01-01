// @vitest-environment node
/// <reference types="vite/client" />
import { createHash, randomBytes } from "node:crypto"
import { convexTest } from "convex-test"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { DELETE as revokeSession, POST as issueSession } from "../app/api/v1/recipient-session/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

const { fetchAction, fetchMutation, getDashboardConvexSession } = vi.hoisted(() => ({
  fetchAction: vi.fn(),
  fetchMutation: vi.fn(),
  getDashboardConvexSession: vi.fn(),
}))
vi.mock("convex/nextjs", () => ({ fetchAction, fetchMutation }))
vi.mock("../lib/convex-auth", () => ({ getDashboardConvexSession }))

const modules = import.meta.glob("../convex/**/*.ts")
const profile = { name: "Fixture owner", email: "owner@example.test", profileImg: "" }

const jsonRequest = (endpoint: string, body: unknown, token?: string) => new Request(
  `http://localhost/api/v1/${endpoint}`,
  {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  },
)

async function setup() {
  const t = convexTest(schema, modules)
  const alice = t.withIdentity({ subject: "fixture-alice" })
  const bob = t.withIdentity({ subject: "fixture-bob" })
  await alice.mutation(api.owner.createOwner, profile)
  await bob.mutation(api.owner.createOwner, profile)
  const { projectId: alpha } = await alice.mutation(api.project.createProject, { name: "Alpha" })
  const { projectId: beta } = await bob.mutation(api.project.createProject, { name: "Beta" })
  const ids = await t.run(async ({ db }) => {
    const alphaMember = await db.insert("members", { projectId: alpha, developerUserId: "fixture-shared-user" })
    const betaMember = await db.insert("members", { projectId: beta, developerUserId: "fixture-shared-user" })
    const unrelatedMember = await db.insert("members", { projectId: alpha, developerUserId: "fixture-other-user" })
    const alphaNotification = await db.insert("notifications", { projectId: alpha, content: "Alpha message" })
    const betaNotification = await db.insert("notifications", { projectId: beta, content: "Beta message" })
    const otherNotification = await db.insert("notifications", { projectId: alpha, content: "Other recipient message" })
    await db.insert("notificationMembers", { memberId: alphaMember, notificationId: alphaNotification })
    await db.insert("notificationMembers", { memberId: betaMember, notificationId: betaNotification })
    await db.insert("notificationMembers", { memberId: unrelatedMember, notificationId: otherNotification })
    // Fixture for an old cross-project association. Reads must always check both endpoints.
    const historicalLink = await db.insert("notificationMembers", {
      memberId: alphaMember, notificationId: betaNotification,
    })
    return { alphaNotification, betaNotification, otherNotification, historicalLink }
  })
  return { t, alice, bob, alpha, beta, ...ids }
}

beforeEach(() => vi.resetAllMocks())

describe("notification history authority", () => {
  it("returns only an authenticated operator's project history", async () => {
    const { t, alice, bob, alpha, beta, alphaNotification, betaNotification, otherNotification } = await setup()
    expect((await alice.query(api.notification.getNotificationsByProject, { projectId: alpha })).map((row) => row._id))
      .toEqual([otherNotification, alphaNotification])
    expect((await bob.query(api.notification.getNotificationsByProject, { projectId: beta })).map((row) => row._id))
      .toEqual([betaNotification])
    await expect(alice.query(api.notification.getNotificationsByProject, { projectId: beta })).resolves.toEqual([])
    await expect(t.query(api.notification.getNotificationsByProject, { projectId: alpha })).resolves.toEqual([])
  })

  it("issues scoped recipient sessions and loads history through the normal REST and Convex boundaries", async () => {
    const { t, alice, bob, alpha, beta, alphaNotification, betaNotification } = await setup()
    fetchAction.mockImplementation((ref, args) => t.action(ref, args))
    fetchMutation.mockImplementation((ref, args, options) => {
      if (options.token === "verified-alice-token") return alice.mutation(ref, args)
      if (options.token === "verified-bob-token") return bob.mutation(ref, args)
      return t.mutation(ref, args)
    })

    const body = { projectId: alpha, developerUserId: "fixture-shared-user" }
    getDashboardConvexSession.mockResolvedValue(null)
    expect((await issueSession(jsonRequest("recipient-session", body))).status).toBe(401)
    getDashboardConvexSession.mockResolvedValue({ userId: "fixture-bob", token: "verified-bob-token" })
    expect((await issueSession(jsonRequest("recipient-session", body))).status).toBe(404)
    getDashboardConvexSession.mockResolvedValue({ userId: "fixture-alice", token: "verified-alice-token" })
    const issued = await issueSession(jsonRequest("recipient-session", body))
    expect(issued.status).toBe(200)
    expect(issued.headers.get("cache-control")).toBe("no-store")
    const { recipientSession: alphaToken } = await issued.json()

    const betaToken = randomBytes(32).toString("base64url")
    await bob.mutation(api.recipientSession.createRecipientSession, {
      projectId: beta,
      developerUserId: "fixture-shared-user",
      tokenDigest: createHash("sha256").update(betaToken).digest("hex"),
    })
    await expect(t.action(api.member.getNotifications, { recipientSessionToken: betaToken })).resolves.toEqual([
      expect.objectContaining({ _id: betaNotification }),
    ])
    expect((await readHistory(jsonRequest("get-notifications", { ...body, apiKey: "synthetic-send-key" }))).status)
      .toBe(401)
    expect((await readHistory(jsonRequest("get-notifications", body, randomBytes(32).toString("base64url")))).status)
      .toBe(401)

    const read = await readHistory(jsonRequest("get-notifications", {
      projectId: beta, developerUserId: "fixture-other-user",
    }, alphaToken))
    expect(read.status).toBe(200)
    expect(read.headers.get("cache-control")).toBe("no-store")
    const { notifications } = await read.json()
    expect(notifications.map((row: { _id: string }) => row._id)).toEqual([alphaNotification])

    const digest = createHash("sha256").update(alphaToken).digest("hex")
    await t.run(async ({ db }) => {
      const session = await db.query("recipientSessions").withIndex("by_digest", (q) => q.eq("tokenDigest", digest)).unique()
      if (!session) throw new Error("Missing fixture session")
      await db.patch(session._id, { expiresAt: 0 })
    })
    await expect(t.action(api.member.getNotifications, { recipientSessionToken: alphaToken })).resolves.toBeNull()
    expect((await readHistory(jsonRequest("get-notifications", body, alphaToken))).status).toBe(401)
  })

  it("revokes only the verified owner's recipient session across relay and history authorization", async () => {
    const { t, alice, bob, alpha, beta } = await setup()
    fetchAction.mockImplementation((ref, args) => t.action(ref, args))
    fetchMutation.mockImplementation((ref, args, options) => {
      if (options.token === "verified-alice-token") return alice.mutation(ref, args)
      if (options.token === "verified-bob-token") return bob.mutation(ref, args)
      return t.mutation(ref, args)
    })
    const token = randomBytes(32).toString("base64url")
    const session = {
      projectId: alpha, developerUserId: "fixture-shared-user",
      tokenDigest: createHash("sha256").update(token).digest("hex"),
    }
    await alice.mutation(api.recipientSession.createRecipientSession, session)
    const revoke = (projectId: string = alpha, origin = "http://localhost") => revokeSession(
      new Request("http://localhost/api/v1/recipient-session", {
        method: "DELETE",
        headers: { Origin: origin, "X-Project-Id": projectId, "X-Recipient-Session": token },
      }),
    )
    const resolve = () => t.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken: token })

    getDashboardConvexSession.mockResolvedValue(null)
    expect((await revoke()).status).toBe(401)
    getDashboardConvexSession.mockResolvedValue({ userId: "fixture-bob", token: "verified-bob-token" })
    expect((await revoke()).status).toBe(404)
    expect((await revoke(beta)).status).toBe(204)
    await expect(resolve()).resolves.toMatchObject({ projectId: alpha })

    getDashboardConvexSession.mockResolvedValue({ userId: "fixture-alice", token: "verified-alice-token" })
    expect((await revoke(alpha, "http://other.example.test")).status).toBe(403)
    expect((await revoke()).status).toBe(204)
    expect((await revoke()).status).toBe(204)
    await expect(resolve()).resolves.toBeNull()
    expect((await readHistory(jsonRequest("get-notifications", {}, token))).status).toBe(401)
    await expect(alice.mutation(api.recipientSession.createRecipientSession, session))
      .rejects.toThrow("RECIPIENT_SESSION_ALREADY_EXISTS")
  })

  it("traverses a large recipient history in bounded chronological REST pages", async () => {
    const { t, alice, alpha } = await setup()
    const recipient = "large-history-recipient"
    const token = randomBytes(32).toString("base64url")
    await alice.mutation(api.recipientSession.createRecipientSession, {
      projectId: alpha, developerUserId: recipient,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
    })
    const expected = await t.run(async ({ db }) => {
      const memberId = await db.insert("members", { projectId: alpha, developerUserId: recipient })
      const ids = []
      for (let index = 0; index < 276; index++) {
        const notificationId = await db.insert("notifications", {
          projectId: alpha, content: "Synthetic historical row " + "x".repeat(200),
        })
        await db.insert("notificationMembers", { notificationId, memberId, projectId: alpha })
        ids.push(notificationId)
      }
      return ids.reverse()
    })
    fetchAction.mockImplementation((ref, args) => t.action(ref, args))

    let cursor: string | undefined
    const ids: string[] = []
    const pageBytes: number[] = []
    do {
      const request = jsonRequest("get-notifications", {}, token)
      const url = new URL(request.url)
      if (cursor) url.searchParams.set("cursor", cursor)
      const response = await readHistory(new Request(url, { method: "POST", headers: request.headers }))
      expect(response.status).toBe(200)
      const text = await response.text()
      const page = JSON.parse(text)
      pageBytes.push(Buffer.byteLength(text))
      expect(page.notifications).toHaveLength(pageBytes.length < 12 ? 25 : 1)
      ids.push(...page.notifications.map((row: { _id: string }) => row._id))
      cursor = page.nextCursor
    } while (cursor && pageBytes.length < 12)

    expect(pageBytes).toHaveLength(12)
    expect(cursor).toBeUndefined()
    expect(ids).toEqual(expected)
    expect(Math.max(...pageBytes)).toBeLessThan(12_000)
    if (process.env.SENDIFY_PROFILE_HISTORY === "1") {
      process.stdout.write(`History profile: ${pageBytes.length} pages, largest page ${Math.max(...pageBytes)} bytes\n`)
    }
  })

  it("distinguishes a valid empty feed from an invalid session", async () => {
    const { t, alice, alpha } = await setup()
    const token = randomBytes(32).toString("base64url")
    await alice.mutation(api.recipientSession.createRecipientSession, {
      projectId: alpha,
      developerUserId: "future-fixture-recipient",
      tokenDigest: createHash("sha256").update(token).digest("hex"),
    })
    await expect(t.action(api.member.getNotifications, { recipientSessionToken: token })).resolves.toEqual([])
  })
})
