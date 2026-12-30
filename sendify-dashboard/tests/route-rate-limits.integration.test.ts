// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { fetchAction, fetchMutation } from "convex/nextjs"
import { ConvexError } from "convex/values"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const now = Date.parse("2026-12-30T12:00:00Z")

// Match ConvexHttpClient's decoded error response when the test transport calls the backend directly.
async function throughHttpTransport<T>(result: Promise<T>): Promise<T> {
  try {
    return await result
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") {
      throw new ConvexError(JSON.parse(error.data))
    }
    throw error
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.resetModules()
})

it("shares verified recipient budgets across independently loaded and restarted route handlers", async () => {
  vi.useFakeTimers({ now })
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "route-limit-test-owner" })
  await owner.mutation(api.owner.createOwner, {
    name: "Rate limit fixture", email: "rate-limit@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Primary project" })
  const { projectId: neighbor } = await owner.mutation(api.project.createProject, { name: "Adjacent project" })
  const recipient = "test-recipient"
  const scopes = [
    { projectId, developerUserId: recipient },
    { projectId, developerUserId: recipient },
    { projectId: neighbor, developerUserId: recipient },
    { projectId, developerUserId: "different-recipient" },
  ]
  const [firstToken, rotatedToken, neighborToken, differentRecipientToken] = await Promise.all(scopes.map(async (scope, index) => {
    const token = Buffer.alloc(32, index + 1).toString("base64url")
    const tokenDigest = createHash("sha256").update(token).digest("hex")
    await owner.mutation(api.recipientSession.createRecipientSession, { ...scope, tokenDigest })
    return token
  }))
  if (!firstToken || !rotatedToken || !neighborToken || !differentRecipientToken) throw new Error("Expected four fixture sessions")
  const notificationId = await backend.run(async ({ db }) => {
    const memberId = await db.insert("members", { projectId, developerUserId: recipient })
    const id = await db.insert("notifications", { projectId, content: "Test notification" })
    await db.insert("notificationMembers", { projectId, memberId, notificationId: id })
    return id
  })

  vi.mocked(fetchAction).mockImplementation((...[reference, args = {}]) => throughHttpTransport(backend.action(reference, args)))
  vi.mocked(fetchMutation).mockImplementation((...[reference, args = {}]) => throughHttpTransport(backend.mutation(reference, args)))

  const readA = (await import("../app/api/v1/get-notifications/route")).POST
  vi.resetModules()
  const readB = (await import("../app/api/v1/get-notifications/route")).POST
  const dismissB = (await import("../app/api/v1/delete-notifications/route")).POST
  expect(readA).not.toBe(readB)

  const request = (operation: string, token: string, forwarded: number, body?: unknown) =>
    new NextRequest(`https://dashboard.example.test/api/v1/${operation}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "X-Forwarded-For": `192.0.2.${forwarded}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const read = (handler: typeof readA, token: string, forwarded = 1) =>
    handler(request("get-notifications", token, forwarded))
  const dismiss = (token: string, forwarded = 1) =>
    dismissB(request("delete-notifications", token, forwarded, { notificationId }))

  const invalid = await read(readA, Buffer.alloc(32, 100).toString("base64url"))
  expect(invalid.status).toBe(401)
  const successes = await Promise.all(Array.from({ length: 60 }, (_, index) =>
    read(index % 2 === 0 ? readA : readB, index % 2 === 0 ? firstToken : rotatedToken, index + 1),
  ))
  expect(successes.map((response) => response.status)).toEqual(Array<number>(60).fill(200))
  expect(await successes[0]?.json()).toMatchObject({
    notifications: [expect.objectContaining({ _id: notificationId })],
  })

  vi.resetModules()
  const restartedRead = (await import("../app/api/v1/get-notifications/route")).POST
  expect(restartedRead).not.toBe(readA)
  vi.setSystemTime(now + 15_500)
  const denied = await read(restartedRead, rotatedToken, 250)
  expect(denied.status).toBe(429)
  expect(denied.headers.get("Retry-After")).toBe("45")
  expect(denied.headers.get("Cache-Control")).toBe("no-store")
  expect((await read(readA, neighborToken)).status).toBe(200)
  expect((await read(readB, differentRecipientToken)).status).toBe(200)

  for (let index = 0; index < 30; index++) {
    expect((await dismiss(index % 2 === 0 ? firstToken : rotatedToken, index + 1)).status).toBe(200)
  }
  const dismissDenied = await dismiss(firstToken, 200)
  expect(dismissDenied.status).toBe(429)
  expect(dismissDenied.headers.get("Retry-After")).toBe("60")
  expect(await backend.run(({ db }) => db.query("notificationMembers").collect())).toEqual([])

  vi.setSystemTime(now + 60_000)
  await backend.mutation(internal.requestLimits.deleteExpired, {})
  expect((await read(restartedRead, rotatedToken)).status).toBe(200)
  expect(await backend.run(({ db }) => db.query("requestBudgets").collect())).toEqual([
    expect.objectContaining({ operation: "GET_NOTIFICATIONS", projectId: neighbor, count: 1 }),
    expect.objectContaining({ operation: "GET_NOTIFICATIONS", projectId, actor: "different-recipient", count: 1 }),
    expect.objectContaining({ operation: "DELETE_NOTIFICATIONS", projectId, count: 30 }),
    expect.objectContaining({ operation: "GET_NOTIFICATIONS", projectId, actor: recipient, count: 1 }),
  ])
})

it("fails closed with a dependency error when the shared recipient budget is unavailable", async () => {
  const { POST: read } = await import("../app/api/v1/get-notifications/route")
  const { POST: dismiss } = await import("../app/api/v1/delete-notifications/route")
  vi.mocked(fetchAction).mockRejectedValue(new Error("Storage unavailable"))
  vi.mocked(fetchMutation).mockRejectedValue(new Error("Storage unavailable"))
  const token = Buffer.alloc(32, 40).toString("base64url")
  const headers = { Authorization: `Bearer ${token}` }
  const readResponse = await read(new NextRequest("https://dashboard.example.test/api/v1/get-notifications", {
    method: "POST", headers,
  }))
  const dismissResponse = await dismiss(new NextRequest("https://dashboard.example.test/api/v1/delete-notifications", {
    method: "POST", headers, body: JSON.stringify({ notificationId: "fixture-notification" }),
  }))
  expect(readResponse.status).toBe(500)
  expect(await readResponse.json()).toMatchObject({ success: false, code: "RECIPIENT_HISTORY_UNAVAILABLE" })
  expect(dismissResponse.status).toBe(500)
  expect(await dismissResponse.json()).toMatchObject({ success: false, code: "RECIPIENT_DISMISSAL_UNAVAILABLE" })
})
