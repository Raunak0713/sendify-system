// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { POST } from "../app/api/v1/delete-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const firstToken = Buffer.alloc(32, 1).toString("base64url")
const otherRecipientToken = Buffer.alloc(32, 2).toString("base64url")
const otherProjectToken = Buffer.alloc(32, 3).toString("base64url")
const expiredToken = Buffer.alloc(32, 4).toString("base64url")
const digest = (token: string) => createHash("sha256").update(token).digest("hex")

async function setup() {
  const backend = convexTest(schema, modules)
  const firstOwner = backend.withIdentity({ subject: "owner-a" })
  const otherOwner = backend.withIdentity({ subject: "owner-b" })
  const ids = await backend.run(async (ctx) => {
    const owner = await ctx.db.insert("owners", {
      name: "Owner A",
      email: "a@example.test",
      clerkId: "owner-a",
      profileImg: "",
      maxProjects: 3,
      totalNotifications: 0,
      totalCredits: 10,
      remainingCredits: 10,
      notificationSent: 0,
    })
    const other = await ctx.db.insert("owners", {
      name: "Owner B",
      email: "b@example.test",
      clerkId: "owner-b",
      profileImg: "",
      maxProjects: 3,
      totalNotifications: 0,
      totalCredits: 10,
      remainingCredits: 10,
      notificationSent: 0,
    })
    const projectId = await ctx.db.insert("projects", { name: "First", ownerId: owner, APIKEY: "synthetic-a" })
    const otherProjectId = await ctx.db.insert("projects", { name: "Second", ownerId: other, APIKEY: "synthetic-b" })
    const memberId = await ctx.db.insert("members", { projectId, developerUserId: "recipient-a" })
    const peerId = await ctx.db.insert("members", { projectId, developerUserId: "recipient-b" })
    const otherMemberId = await ctx.db.insert("members", {
      projectId: otherProjectId,
      developerUserId: "recipient-a",
    })
    const notificationId = await ctx.db.insert("notifications", { projectId, content: "First" })
    const distinctNotificationId = await ctx.db.insert("notifications", { projectId, content: "Distinct" })
    const otherNotificationId = await ctx.db.insert("notifications", { projectId: otherProjectId, content: "Second" })
    const firstLink = await ctx.db.insert("notificationMembers", { notificationId, memberId })
    const peerLink = await ctx.db.insert("notificationMembers", { notificationId, memberId: peerId })
    const distinctLink = await ctx.db.insert("notificationMembers", {
      notificationId: distinctNotificationId,
      memberId,
    })
    const otherLink = await ctx.db.insert("notificationMembers", {
      notificationId: otherNotificationId,
      memberId: otherMemberId,
    })
    const mismatchedLink = await ctx.db.insert("notificationMembers", {
      notificationId: otherNotificationId,
      memberId,
    })
    await ctx.db.insert("recipientSessions", {
      projectId,
      developerUserId: "recipient-a",
      tokenDigest: digest(expiredToken),
      expiresAt: 1,
    })

    return {
      owner,
      projectId,
      memberId,
      otherProjectId,
      otherMemberId,
      notificationId,
      distinctNotificationId,
      otherNotificationId,
      firstLink,
      peerLink,
      distinctLink,
      otherLink,
      mismatchedLink,
    }
  })

  for (const [actor, projectId, developerUserId, token] of [
    [firstOwner, ids.projectId, "recipient-a", firstToken],
    [firstOwner, ids.projectId, "recipient-b", otherRecipientToken],
    [otherOwner, ids.otherProjectId, "recipient-a", otherProjectToken],
  ] as const) {
    await actor.mutation(api.recipientSession.createRecipientSession, {
      projectId,
      developerUserId,
      tokenDigest: digest(token),
    })
  }

  vi.mocked(fetchMutation).mockImplementation((...args) => {
    const [reference, input = {}] = args
    return backend.mutation(reference, input)
  })

  return { backend, firstOwner, otherOwner, ids }
}

function dismiss(notificationId: string, token?: string) {
  return POST(
    new NextRequest("http://localhost/api/v1/delete-notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ notificationId, developerUserId: "recipient-b" }),
    }),
  )
}

afterEach(() => vi.resetAllMocks())

describe("recipient dismissal permissions", () => {
  it("removes only the recipient association through REST and remains dismissed on a fresh history read", async () => {
    const { backend, ids } = await setup()

    expect((await dismiss(ids.notificationId, firstToken)).status).toBe(200)
    expect((await dismiss(ids.notificationId, firstToken)).status).toBe(200)

    const history = await backend.action(api.member.getNotifications, { recipientSessionToken: firstToken })
    expect(history?.map((notification) => notification._id)).toEqual([ids.distinctNotificationId])

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(ids.firstLink)).toBeNull()
      expect(await ctx.db.get(ids.peerLink)).not.toBeNull()
      expect(await ctx.db.get(ids.distinctLink)).not.toBeNull()
      expect(await ctx.db.get(ids.otherLink)).not.toBeNull()
    })
  })

  it("denies absent and expired credentials, and leaves out-of-scope records unchanged", async () => {
    const { backend, ids } = await setup()

    expect((await dismiss(ids.distinctNotificationId)).status).toBe(401)
    expect((await dismiss(ids.distinctNotificationId, expiredToken)).status).toBe(401)
    expect((await dismiss(ids.distinctNotificationId, otherRecipientToken)).status).toBe(200)
    expect((await dismiss(ids.distinctNotificationId, otherProjectToken)).status).toBe(200)

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(ids.distinctLink)).not.toBeNull()
      expect(await ctx.db.get(ids.otherLink)).not.toBeNull()
      expect(await ctx.db.get(ids.mismatchedLink)).not.toBeNull()
    })
  })

  it("requires project ownership for bulk dismissal and audits only the matching project", async () => {
    const { backend, firstOwner, otherOwner, ids } = await setup()
    const args = { projectId: ids.projectId, memberId: ids.memberId }

    await expect(backend.mutation(api.member.deleteUserNotifications, args)).rejects.toThrow("Forbidden")
    await expect(otherOwner.mutation(api.member.deleteUserNotifications, args)).rejects.toThrow("Forbidden")
    await expect(
      firstOwner.mutation(api.member.deleteUserNotifications, {
        projectId: ids.projectId,
        memberId: ids.otherMemberId,
      }),
    ).rejects.toThrow("Forbidden")
    expect(await backend.run((ctx) => ctx.db.query("notificationDismissalAudits").collect())).toEqual([])

    await expect(firstOwner.mutation(api.member.deleteUserNotifications, args)).resolves.toEqual({ removedCount: 2 })

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(ids.firstLink)).toBeNull()
      expect(await ctx.db.get(ids.distinctLink)).toBeNull()
      expect(await ctx.db.get(ids.peerLink)).not.toBeNull()
      expect(await ctx.db.get(ids.otherLink)).not.toBeNull()
      expect(await ctx.db.get(ids.mismatchedLink)).not.toBeNull()
      const audits = await ctx.db
        .query("notificationDismissalAudits")
        .withIndex("by_project", (q) => q.eq("projectId", ids.projectId))
        .collect()
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        actorOwnerId: ids.owner,
        projectId: ids.projectId,
        memberId: ids.memberId,
        removedCount: 2,
      })
    })
  })
})
