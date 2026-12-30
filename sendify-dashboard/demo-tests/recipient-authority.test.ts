// @vitest-environment node
/// <reference types="vite/client" />

import { auth } from "@clerk/nextjs/server"
import { fetchQuery } from "convex/nextjs"
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { POST as getHistory } from "../../sendify-test/app/api/v1/get-notifications/route"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchQuery: vi.fn() }))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")
const aliceSubject = "demo-clerk-alice"
const bobSubject = "demo-clerk-bob"
const sessionToken = "demo-convex-session-token"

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
  expect(fetchQuery).toHaveBeenCalledWith(api.member.getNotifications, { projectId: ids.projectId }, { token: sessionToken })
  const payload = await response.json()
  expect(payload.notifications.map((notification: { _id: string }) => notification._id).sort()).toEqual(
    [ids.firstId, ids.anotherId].sort(),
  )

  expect(await alice.query(api.member.getNotifications, { projectId: ids.otherProjectId })).toMatchObject([
    { _id: ids.otherProjectNotificationId },
  ])
  expect(await bob.query(api.member.getNotifications, { projectId: ids.projectId })).toMatchObject([
    { _id: ids.firstId },
  ])
  expect(await bob.query(api.member.getNotifications, { projectId: ids.otherProjectId })).toEqual([])
})
