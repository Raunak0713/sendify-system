// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { fetchAction, fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { OPTIONS as preflightDismissal, POST as dismiss } from "../app/api/v1/delete-notifications/route"
import { OPTIONS as preflightHistory, POST as history } from "../app/api/v1/get-notifications/route"
import { POST as issueSession } from "../app/api/v1/recipient-session/route"
import { POST as send } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"
import { getDashboardConvexSession } from "../lib/convex-auth"
import { POST as createOrder } from "../app/api/v1/create-order/route"
import { POST as verifyPayment } from "../app/api/v1/verify-payment/route"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn() }))
vi.mock("../lib/convex-auth", () => ({ getDashboardConvexSession: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const recipient = "shared-external-id"
const otherRecipient = "another-external-id"
const profile = { name: "Authorization fixture", email: "fixture@example.test", profileImg: "" }
const serviceKey = "fixture-alpha-service-key"
const invalidRecipientToken = Buffer.alloc(32, 38).toString("base64url")

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function request(endpoint: string, body: unknown, headers?: HeadersInit) {
  const requestHeaders = new Headers(headers)
  requestHeaders.set("Content-Type", "application/json")
  return new NextRequest(`https://authorization.example.test/api/v1/${endpoint}`, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify(body),
  })
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` }
}

function projectCredential(projectId: Id<"projects">) {
  return { "x-api-key": serviceKey, "x-project-id": projectId }
}

async function setup() {
  const backend = convexTest(schema, modules)
  const alice = backend.withIdentity({ subject: "auth-matrix-alice" })
  const bob = backend.withIdentity({ subject: "auth-matrix-bob" })
  const aliceId = await alice.mutation(api.owner.createOwner, profile)
  const bobId = await bob.mutation(api.owner.createOwner, profile)
  const { projectId: alpha } = await alice.mutation(api.project.createProject, { name: "Alpha" })
  const { projectId: beta } = await bob.mutation(api.project.createProject, { name: "Beta" })
  await backend.run((ctx) => ctx.db.patch(alpha, { APIKEY: serviceKey }))

  const forToken = (token?: string) =>
    token === "alice-token" ? alice : token === "bob-token" ? bob : backend

  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [reference, args = {}, options] = parameters
    return forToken(options?.token).action(reference, args)
  })
  vi.mocked(fetchMutation).mockImplementation((...parameters) => {
    const [reference, args = {}, options] = parameters
    return forToken(options?.token).mutation(reference, args)
  })
  vi.stubEnv("SOCKET_SERVER_URL", "https://relay.authorization.example.test")
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-publisher-token")
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })))

  function signInAs(actor: "alice" | "bob" | "anonymous") {
    vi.mocked(getDashboardConvexSession).mockResolvedValue(
      actor === "anonymous" ? null : { userId: `auth-matrix-${actor}`, token: `${actor}-token` },
    )
  }

  function storedState() {
    return backend.run(async ({ db }) => ({
      projects: await db.query("projects").collect(),
      notifications: await db.query("notifications").collect(),
      members: await db.query("members").collect(),
      links: await db.query("notificationMembers").collect(),
      sessions: await db.query("recipientSessions").collect(),
      dismissalAudits: await db.query("notificationDismissalAudits").collect(),
      usage: [(await db.get(aliceId))?.notificationSent, (await db.get(bobId))?.notificationSent],
    }))
  }

  return { backend, alice, bob, alpha, beta, signInAs, storedState }
}

it("applies the same owner and scoped service decisions in REST and Convex", async () => {
  vi.useFakeTimers()
  const { backend, alice, bob, alpha, beta, signInAs, storedState } = await setup()
  const payload = { projectId: alpha, userIds: [recipient], content: "Authorized owner's message" }
  const baseline = await storedState()

  for (const [actor, convex] of [["anonymous", backend], ["bob", bob]] as const) {
    signInAs(actor)
    const rejected = await send(request("send-notifications", payload))
    expect(rejected.status).toBe(401)
    expect(await rejected.json()).toEqual({ success: false, error: "Unauthorized", code: "UNAUTHORIZED" })
    await expect(convex.action(api.notification.sendNotifications, payload)).resolves.toEqual({ error: "UNAUTHORIZED" })
    await expect(convex.query(api.project.getProjectById, { projectId: alpha })).resolves.toBeNull()
    await expect(convex.query(api.notification.getNotificationsByProject, { projectId: alpha })).resolves.toEqual([])
    await expect(convex.mutation(api.project.changeProjectName, { id: alpha, name: "Denied" })).rejects.toThrow()
  }

  signInAs("anonymous")
  const wrongProject = { ...payload, projectId: beta }
  const rejectedService = await send(request("send-notifications", wrongProject, projectCredential(beta)))
  expect(rejectedService.status).toBe(401)
  await expect(backend.action(api.notification.sendNotifications, { ...wrongProject, apiKey: serviceKey }))
    .resolves.toEqual({ error: "UNAUTHORIZED" })
  expect(await storedState()).toEqual(baseline)

  signInAs("alice")
  const acceptedOwner = await send(request("send-notifications", payload))
  expect(acceptedOwner.status).toBe(200)
  const ownerResult = await acceptedOwner.json()
  expect(ownerResult).toMatchObject({ success: true, projectId: alpha, notificationId: expect.any(String) })

  signInAs("anonymous")
  const acceptedService = await send(request(
    "send-notifications", { ...payload, content: "Authorized service message" }, projectCredential(alpha),
  ))
  expect(acceptedService.status).toBe(200)
  const serviceResult = await acceptedService.json()
  expect(serviceResult).toMatchObject({ success: true, projectId: alpha, notificationId: expect.any(String) })
  expect(serviceResult.notificationId).not.toBe(ownerResult.notificationId)

  const project = await alice.query(api.project.getProjectById, { projectId: alpha })
  expect(project?.project).toMatchObject({ _id: alpha, name: "Alpha" })
  expect(project?.project).not.toHaveProperty("APIKEY")
  expect(project?.project).not.toHaveProperty("sendKeyHash")
  const alphaHistory = await alice.query(api.notification.getNotificationsByProject, { projectId: alpha })
  expect(alphaHistory.map(({ _id }) => _id)).toEqual([serviceResult.notificationId, ownerResult.notificationId])
  await expect(bob.query(api.notification.getNotificationsByProject, { projectId: alpha })).resolves.toEqual([])

  const after = await storedState()
  expect(after.notifications.map(({ _id, projectId }) => [_id, projectId])).toEqual([
    [ownerResult.notificationId, alpha], [serviceResult.notificationId, alpha],
  ])
  expect(after.members).toHaveLength(1)
  expect(after.links).toHaveLength(2)
  expect(after.usage).toEqual([2, 0])
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
})

it("scopes session issuance, history, and dismissal to permitted owners and recipients", async () => {
  const { backend, alice, bob, alpha, beta, signInAs, storedState } = await setup()
  const { alphaId, betaId, otherId, alphaMemberId } = await backend.run(async ({ db }) => {
    async function seed(projectId: Id<"projects">, developerUserId: string, content: string) {
      const memberId = await db.insert("members", { projectId, developerUserId })
      const notificationId = await db.insert("notifications", { projectId, content })
      await db.insert("notificationMembers", { projectId, memberId, notificationId })
      return { memberId, notificationId }
    }
    const alphaRow = await seed(alpha, recipient, "Alpha history")
    const betaRow = await seed(beta, recipient, "Beta history")
    const otherRow = await seed(alpha, otherRecipient, "Other recipient")
    return {
      alphaId: alphaRow.notificationId,
      betaId: betaRow.notificationId,
      otherId: otherRow.notificationId,
      alphaMemberId: alphaRow.memberId,
    }
  })

  const issue = (projectId: Id<"projects">, developerUserId = recipient) =>
    issueSession(request("recipient-session", { projectId, developerUserId }))
  const unscopedIssue = {
    projectId: alpha,
    developerUserId: recipient,
    tokenDigest: createHash("sha256").update(invalidRecipientToken).digest("hex"),
  }

  const beforeIssue = await storedState()
  signInAs("anonymous")
  expect((await issue(alpha)).status).toBe(401)
  await expect(backend.mutation(api.recipientSession.createRecipientSession, unscopedIssue)).resolves.toBeNull()
  signInAs("bob")
  expect((await issue(alpha)).status).toBe(404)
  await expect(bob.mutation(api.recipientSession.createRecipientSession, unscopedIssue)).resolves.toBeNull()
  expect(await storedState()).toEqual(beforeIssue)

  async function issueToken(response: Response): Promise<string> {
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ success: true, recipientSession: expect.any(String) })
    return body.recipientSession
  }

  const betaToken = await issueToken(await issue(beta))
  signInAs("alice")
  const alphaToken = await issueToken(await issue(alpha))
  const otherToken = await issueToken(await issue(alpha, otherRecipient))
  const beforeDismissal = await storedState()
  expect(beforeDismissal.sessions).toHaveLength(3)

  for (const [token, expectedId] of [[alphaToken, alphaId], [betaToken, betaId], [otherToken, otherId]] as const) {
    const response = await history(request("get-notifications", {}, bearer(token)))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, notifications: [expect.objectContaining({ _id: expectedId })] })
    await expect(backend.action(api.member.getNotifications, { recipientSessionToken: token }))
      .resolves.toEqual([expect.objectContaining({ _id: expectedId })])
  }

  const dismissAlpha = (headers?: HeadersInit) =>
    dismiss(request("delete-notifications", { notificationId: alphaId }, headers))
  for (const headers of [undefined, projectCredential(alpha), bearer(invalidRecipientToken)]) {
    expect((await history(request("get-notifications", {}, headers))).status).toBe(401)
    expect((await dismissAlpha(headers)).status).toBe(401)
  }
  await expect(backend.action(api.member.getNotifications, { recipientSessionToken: invalidRecipientToken })).resolves.toBeNull()
  await expect(backend.mutation(api.notification.deleteNotificationForMember, {
    notificationId: alphaId, recipientSessionToken: invalidRecipientToken,
  })).resolves.toBe("unauthorized")

  for (const token of [betaToken, otherToken]) {
    expect((await dismissAlpha(bearer(token))).status).toBe(200)
    await backend.mutation(api.notification.deleteNotificationForMember, {
      notificationId: alphaId, recipientSessionToken: token,
    })
  }
  const bulk = { projectId: alpha, memberId: alphaMemberId }
  await expect(backend.mutation(api.member.deleteUserNotifications, bulk)).rejects.toThrow("Forbidden")
  await expect(bob.mutation(api.member.deleteUserNotifications, bulk)).rejects.toThrow("Forbidden")
  expect(await storedState()).toEqual(beforeDismissal)

  expect((await dismissAlpha(bearer(alphaToken))).status).toBe(200)
  await expect(backend.action(api.member.getNotifications, { recipientSessionToken: alphaToken })).resolves.toEqual([])
  const after = await storedState()
  expect(after).toEqual({
    ...beforeDismissal,
    links: beforeDismissal.links.filter(({ notificationId }) => notificationId !== alphaId),
  })

  await expect(alice.mutation(api.member.deleteUserNotifications, bulk)).resolves.toEqual({ removedCount: 0 })
  expect((await storedState()).dismissalAudits).toEqual([
    expect.objectContaining({ projectId: alpha, memberId: alphaMemberId, removedCount: 0 }),
  ])
})

it("limits browser preflight and recipient access to configured origins and authorized sessions", async () => {
  const allowedOrigin = "https://embed.example.test"
  const unapprovedOrigin = "https://unapproved.example.test"
  const dashboardOrigin = "https://authorization.example.test"
  vi.stubEnv("SENDIFY_EMBED_ORIGINS", ` ${allowedOrigin}, http://localhost:3001 , *, https://not-an-origin.example.test/app`)
  const { backend, alpha, signInAs, storedState } = await setup()
  const notificationId = await backend.run(async ({ db }) => {
    const memberId = await db.insert("members", { projectId: alpha, developerUserId: recipient })
    const notificationId = await db.insert("notifications", { projectId: alpha, content: "Browser history" })
    await db.insert("notificationMembers", { projectId: alpha, memberId, notificationId })
    return notificationId
  })
  const sessionBody = { projectId: alpha, developerUserId: recipient }
  signInAs("alice")
  const issued = await issueSession(request("recipient-session", sessionBody, { Origin: dashboardOrigin }))
  expect(issued.status).toBe(200)
  expect(issued.headers.has("Access-Control-Allow-Origin")).toBe(false)
  const { recipientSession } = await issued.json()

  for (const [endpoint, preflight, post, body, headers] of [
    ["get-notifications", preflightHistory, history, {}, "Authorization"],
    ["delete-notifications", preflightDismissal, dismiss, { notificationId }, "Authorization, Content-Type"],
  ] as const) {
    const options = (origin: string, method = "POST", requested = headers.toLowerCase()) =>
      preflight(new Request(`${dashboardOrigin}/api/v1/${endpoint}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": method,
          "Access-Control-Request-Headers": requested,
        },
      }))

    const approved = options(allowedOrigin)
    expect(approved.status).toBe(204)
    expect(approved.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin)
    expect(approved.headers.get("Access-Control-Allow-Methods")).toBe("POST")
    expect(approved.headers.get("Access-Control-Allow-Headers")).toBe(headers)
    expect(approved.headers.get("Vary")).toBe("Origin, Access-Control-Request-Method, Access-Control-Request-Headers")
    expect(approved.headers.has("Access-Control-Allow-Credentials")).toBe(false)

    for (const denied of [
      options(unapprovedOrigin),
      options("null"),
      options("https://not-an-origin.example.test"),
      options(allowedOrigin, "DELETE"),
      options(allowedOrigin, "POST", "X-Api-Key"),
    ]) {
      expect(denied.status).toBe(403)
      expect(denied.headers.has("Access-Control-Allow-Origin")).toBe(false)
    }

    function browserRequest(origin: string, authorization?: string) {
      const headers = new Headers({ Origin: origin })
      if (authorization) headers.set("Authorization", authorization)
      const hasBody = endpoint === "delete-notifications"
      if (hasBody) headers.set("Content-Type", "application/json")
      return new NextRequest(`${dashboardOrigin}/api/v1/${endpoint}`, {
        method: "POST", headers, body: hasBody ? JSON.stringify(body) : undefined,
      })
    }
    const baseline = await storedState()
    const blocked = await post(browserRequest(unapprovedOrigin, bearer(recipientSession).Authorization))
    expect(blocked.status).toBe(403)
    expect(blocked.headers.has("Access-Control-Allow-Origin")).toBe(false)

    for (const token of [undefined, invalidRecipientToken]) {
      const unauthorized = await post(browserRequest(allowedOrigin, token && bearer(token).Authorization))
      expect(unauthorized.status).toBe(401)
      expect(unauthorized.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin)
      expect(unauthorized.headers.has("Access-Control-Allow-Credentials")).toBe(false)
    }
    expect(await storedState()).toEqual(baseline)

    const response = await post(browserRequest(allowedOrigin, bearer(recipientSession).Authorization))
    expect(response.status).toBe(200)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(allowedOrigin)
    expect(response.headers.get("Access-Control-Expose-Headers")).toBe("X-Request-Id")
    expect(response.headers.get("Vary")).toBe("Origin")
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false)
    const result = await response.json()
    if (endpoint === "get-notifications") {
      expect(result.notifications).toMatchObject([{ _id: notificationId }])
    } else {
      expect(result).toEqual({ success: true, message: "Notification dismissed" })
      expect((await storedState()).links).toHaveLength(0)
    }
  }
})

it("rejects cross-origin requests before dashboard session or mutation handling", async () => {
  const origin = "https://embed.example.test"
  vi.stubEnv("SENDIFY_EMBED_ORIGINS", origin)
  for (const [endpoint, handler] of [
    ["recipient-session", issueSession],
    ["send-notifications", send],
    ["create-order", createOrder],
    ["verify-payment", verifyPayment],
  ] as const) {
    const denied = await handler(request(endpoint, {}, { Origin: origin }))
    expect(denied.status).toBe(403)
    expect(denied.headers.has("Access-Control-Allow-Origin")).toBe(false)
    expect(denied.headers.has("Access-Control-Allow-Credentials")).toBe(false)
  }
  expect(getDashboardConvexSession).not.toHaveBeenCalled()
  expect(fetchMutation).not.toHaveBeenCalled()
  expect(fetchAction).not.toHaveBeenCalled()
})
