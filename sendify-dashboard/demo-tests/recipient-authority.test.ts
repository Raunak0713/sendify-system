// @vitest-environment node
/// <reference types="vite/client" />

import { auth } from "@clerk/nextjs/server"
import { fetchMutation, fetchQuery } from "convex/nextjs"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { POST as dismissNotification } from "../../sendify-test/app/api/v1/delete-notifications/route"
import { POST as getHistory } from "../../sendify-test/app/api/v1/get-notifications/route"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn(), fetchQuery: vi.fn() }))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")
const aliceSubject = "demo-clerk-alice"
const bobSubject = "demo-clerk-bob"
const sessionToken = "demo-convex-session-token"
const deployment = "https://convex.fixture.test"

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", deployment))
afterEach(() => vi.unstubAllEnvs())

async function setup() {
  const backend = convexTest(schema, modules)
  const alice = backend.withIdentity({ subject: aliceSubject })
  const bob = backend.withIdentity({ subject: bobSubject })
  const ids = await backend.run(async (ctx) => {
    const ownerId = await ctx.db.insert("owners", {
      name: "Demo owner", email: "owner@example.test", clerkId: "demo-owner", profileImg: "",
    })
    const projectId = await ctx.db.insert("projects", { ownerId, name: "Demo A", APIKEY: "inert-demo-a" })
    const otherProjectId = await ctx.db.insert("projects", { ownerId, name: "Demo B", APIKEY: "inert-demo-b" })

    const memberId = await ctx.db.insert("members", { projectId, developerUserId: aliceSubject })
    const otherMemberId = await ctx.db.insert("members", {
      projectId: otherProjectId, developerUserId: aliceSubject,
    })
    const peerMemberId = await ctx.db.insert("members", { projectId, developerUserId: bobSubject })
    const firstId = await ctx.db.insert("notifications", { projectId, content: "Alice and Bob's notification" })
    const anotherId = await ctx.db.insert("notifications", { projectId, content: "Alice's other notification" })
    const otherProjectNotificationId = await ctx.db.insert("notifications", {
      projectId: otherProjectId, content: "Alice's other project notification",
    })
    const legacyId = await ctx.db.insert("notifications", { projectId, content: "Legacy ambiguous history" })
    const aliceLinkId = await ctx.db.insert("notificationMembers", {
      memberId, notificationId: firstId, recipientSubject: aliceSubject,
    })
    const aliceOtherLinkId = await ctx.db.insert("notificationMembers", {
      memberId, notificationId: anotherId, recipientSubject: aliceSubject,
    })
    const bobLinkId = await ctx.db.insert("notificationMembers", {
      memberId: peerMemberId, notificationId: firstId, recipientSubject: bobSubject,
    })
    const sameSubjectOtherProjectLinkId = await ctx.db.insert("notificationMembers", {
      memberId: otherMemberId, notificationId: otherProjectNotificationId, recipientSubject: aliceSubject,
    })
    const inconsistentProjectLinkId = await ctx.db.insert("notificationMembers", {
      memberId, notificationId: otherProjectNotificationId, recipientSubject: aliceSubject,
    })
    const unverifiedLegacyLinkId = await ctx.db.insert("notificationMembers", {
      memberId, notificationId: legacyId,
    })

    return {
      projectId, otherProjectId, firstId, anotherId, otherProjectNotificationId, legacyId,
      aliceLinkId, aliceOtherLinkId, bobLinkId, sameSubjectOtherProjectLinkId,
      inconsistentProjectLinkId, unverifiedLegacyLinkId,
    }
  })

  const getToken = vi.fn(async () => sessionToken)
  function signIn(userId: string | null) {
    vi.mocked(auth).mockResolvedValue({ userId, getToken } as unknown as Awaited<ReturnType<typeof auth>>)
  }

  vi.mocked(fetchQuery).mockImplementation((reference, ...args) => {
    const [input = {}, options] = args
    const session = options?.token === sessionToken ? alice : backend
    return session.query(reference, input)
  })

  vi.mocked(fetchMutation).mockImplementation((reference, ...args) => {
    const [input = {}, options] = args
    const session = options?.token === sessionToken ? alice : backend
    return session.mutation(reference, input)
  })

  return { backend, alice, bob, ids, signIn, getToken }
}

function jsonRequest(path: string, body: Record<string, unknown>, contentType = "application/json") {
  return new Request(`http://localhost/api/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: JSON.stringify(body),
  })
}

afterEach(() => vi.resetAllMocks())

it("derives the REST history recipient from the Clerk session and scopes every result to its project", async () => {
  const { backend, alice, bob, ids, signIn, getToken } = await setup()
  const request = () => jsonRequest("get-notifications", { projectId: ids.projectId, developerUserId: bobSubject })

  signIn(null)
  const unauthorized = await getHistory(request())
  expect(unauthorized.status).toBe(401)
  expect(unauthorized.headers.get("cache-control")).toBe("no-store")
  expect(fetchQuery).not.toHaveBeenCalled()
  await expect(backend.query(api.member.getNotifications, { projectId: ids.projectId })).rejects.toThrow("Unauthorized")

  signIn(aliceSubject)
  expect((await getHistory(jsonRequest("get-notifications", { projectId: ids.projectId }, "text/plain"))).status).toBe(415)
  const response = await getHistory(request())
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect(getToken).toHaveBeenCalledWith({ template: "convex" })
  expect(fetchQuery).toHaveBeenCalledWith(api.member.getNotifications, { projectId: ids.projectId }, { token: sessionToken, url: deployment })
  const payload = await response.json()
  expect(payload.notifications.map((notification: { _id: string }) => notification._id).sort()).toEqual(
    [ids.firstId, ids.anotherId].sort(),
  )

  expect((await alice.query(api.member.getNotifications, { projectId: ids.otherProjectId })).notifications).toMatchObject([
    { _id: ids.otherProjectNotificationId },
  ])
  expect((await bob.query(api.member.getNotifications, { projectId: ids.projectId })).notifications).toMatchObject([
    { _id: ids.firstId },
  ])
  expect((await bob.query(api.member.getNotifications, { projectId: ids.otherProjectId })).notifications).toEqual([])
})

it("dismisses one scoped association and retains unrelated, legacy, and cross-project links", async () => {
  const { backend, alice, bob, ids, signIn } = await setup()
  const dismiss = (notificationId: string) => dismissNotification(jsonRequest("delete-notifications", {
    projectId: ids.projectId, notificationId, developerUserId: bobSubject,
  }))

  signIn(null)
  expect((await dismiss(ids.firstId)).status).toBe(401)
  expect(fetchMutation).not.toHaveBeenCalled()
  await expect(backend.mutation(api.member.dismissNotification, {
    projectId: ids.projectId, notificationId: ids.firstId,
  })).rejects.toThrow("Unauthorized")

  signIn(aliceSubject)
  expect((await dismissNotification(jsonRequest("delete-notifications", {
    projectId: ids.projectId, notificationId: ids.firstId,
  }, "text/plain"))).status).toBe(415)
  expect((await dismissNotification(jsonRequest("delete-notifications", {
    projectId: ids.projectId, developerUserId: aliceSubject,
  }))).status).toBe(400)
  expect((await dismiss(ids.otherProjectNotificationId)).status).toBe(200)
  expect((await dismiss(ids.legacyId)).status).toBe(200)
  expect((await dismiss(ids.firstId)).status).toBe(200)
  expect((await dismiss(ids.firstId)).status).toBe(200)
  expect(fetchMutation).toHaveBeenLastCalledWith(api.member.dismissNotification, {
    projectId: ids.projectId, notificationId: ids.firstId,
  }, { token: sessionToken, url: deployment })
  expect((await alice.query(api.member.getNotifications, { projectId: ids.projectId })).notifications).toMatchObject([
    { _id: ids.anotherId },
  ])
  expect((await bob.query(api.member.getNotifications, { projectId: ids.projectId })).notifications).toMatchObject([
    { _id: ids.firstId },
  ])

  await backend.run(async (ctx) => {
    expect(await ctx.db.get(ids.aliceLinkId)).toBeNull()
    expect(await ctx.db.get(ids.firstId)).not.toBeNull()
    for (const id of [
      ids.aliceOtherLinkId, ids.bobLinkId, ids.sameSubjectOtherProjectLinkId,
      ids.inconsistentProjectLinkId, ids.unverifiedLegacyLinkId,
    ]) {
      expect(await ctx.db.get(id)).not.toBeNull()
    }
  })
})
