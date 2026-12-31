// @vitest-environment node
/// <reference types="vite/client" />

import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST } from "../app/api/v1/send-notifications/route"
import { api, internal } from "../convex/_generated/api"
import schema from "../convex/schema"
import { RATE_LIMITS } from "../lib/constants"
import { MAX_SEND_BODY_BYTES } from "../lib/send-request-body"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const sendKey = "send-limits-fixture-key"
const endpoint = "https://dashboard.example.test/api/v1/send-notifications"

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it("enforces the body size before fetching caller or project authority", async () => {
  const body = " ".repeat(MAX_SEND_BODY_BYTES + 1)
  const declared = new NextRequest(endpoint, {
    method: "POST",
    headers: { "Content-Length": String(body.length) },
    body,
  })
  const streamed = new NextRequest(endpoint, {
    method: "POST",
    body: new ReadableStream({
      start(controller) {
        const chunk = new Uint8Array(MAX_SEND_BODY_BYTES).fill(32)
        controller.enqueue(chunk)
        controller.enqueue(new Uint8Array([32]))
        controller.close()
      },
    }),
    duplex: "half",
  })

  expect((await POST(declared)).status).toBe(413)
  expect((await POST(streamed)).status).toBe(413)
  expect(fetchAction).not.toHaveBeenCalled()
})

async function setup() {
  vi.useFakeTimers({ now: new Date("2026-01-02T12:00:00Z") })
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "send-limits-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Send limits", email: "send-limits@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Rate limit fixture" })
  await backend.run(({ db }) => db.patch(projectId, { APIKEY: sendKey }))
  const payload = { projectId, userIds: ["fixture-recipient"], content: "Fixture notification" }
  return { backend, owner, ownerId, payload, projectId }
}

it("shares authenticated send budgets between independent route instances and resets the window", async () => {
  const { backend, owner, ownerId, payload, projectId } = await setup()
  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [reference, args = {}] = parameters
    return backend.action(reference, args)
  })
  vi.resetModules()
  const secondProcess = await import("../app/api/v1/send-notifications/route")
  expect(secondProcess.POST).not.toBe(POST)

  function send(handler: typeof POST, intent: string) {
    return handler(new NextRequest(endpoint, {
      method: "POST",
      headers: {
        "X-API-Key": sendKey,
        "X-Project-ID": projectId,
        "Idempotency-Key": intent,
      },
      body: JSON.stringify(payload),
    }))
  }

  const budget = RATE_LIMITS.SEND_NOTIFICATIONS
  for (let index = 0; index < budget.max; index++) {
    const handler = index % 2 === 0 ? POST : secondProcess.POST
    expect((await send(handler, `limit-fixture-${index}`)).status).toBe(200)
  }
  const blocked = await send(secondProcess.POST, "limited")
  expect(blocked.status).toBe(429)
  expect(blocked.headers.get("Retry-After")).toBe(String(budget.windowMs / 1_000))
  expect((await send(POST, "limit-fixture-0")).status).toBe(200)
  const direct = await backend.action(api.notification.sendNotifications, { ...payload, apiKey: sendKey })
  expect(direct).toEqual({ error: "RATE_LIMIT", retryAfterSeconds: budget.windowMs / 1_000 })

  const readState = () => backend.run(async ({ db }) => ({
    charged: (await db.get(ownerId))?.notificationSent,
    notifications: (await db.query("notifications").collect()).length,
    dispatches: (await db.query("notificationOutbox").collect()).length,
  }))
  expect(await readState()).toEqual({ charged: budget.max, notifications: budget.max, dispatches: budget.max })

  // The dashboard owner has its own budget, independent of SDK sends.
  expect(await owner.action(api.notification.sendNotifications, payload)).toMatchObject({ delivery: "queued" })
  vi.setSystemTime(Date.now() + budget.windowMs)
  expect((await send(secondProcess.POST, "after-reset")).status).toBe(200)
})

it("enforces the canonical action policy before an internal writer can debit quota", async () => {
  const { backend, owner, ownerId, payload, projectId } = await setup()
  const input = { projectId, members: payload.userIds, content: payload.content, subject: "send-limits-owner" }
  const incomplete = { buttonUrl: "https://example.test" }
  const invalid = { buttonText: "View", buttonUrl: "https://user@example.test" }

  for (const action of [incomplete, invalid]) {
    expect(await owner.action(api.notification.sendNotifications, { ...payload, ...action }))
      .toEqual({ error: "INVALID_SEND" })
    expect(await backend.mutation(internal.notification.createNotifications, { ...input, ...action }))
      .toEqual({ error: "INVALID_SEND" })
  }
  await backend.run(async ({ db }) => {
    expect((await db.get(ownerId))?.notificationSent).toBe(0)
    expect(await db.query("notifications").collect()).toEqual([])
    expect(await db.query("notificationOutbox").collect()).toEqual([])
  })

  const valid = { buttonText: " View ", buttonUrl: " https://example.test/path " }
  expect(await owner.action(api.notification.sendNotifications, { ...payload, ...valid }))
    .toMatchObject({ delivery: "queued" })
  expect(await backend.mutation(internal.notification.createNotifications, { ...input, ...valid }))
    .toMatchObject({ projectId })
  await backend.run(async ({ db }) => {
    const rows = await db.query("notifications").collect()
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).toMatchObject({ buttonText: "View", buttonUrl: "https://example.test/path" })
    }
  })
})

it("charges and queues one delivery per exact project-scoped recipient through each writer", async () => {
  const { backend, owner, ownerId, payload, projectId } = await setup()
  const { projectId: neighbor } = await owner.mutation(api.project.createProject, { name: "Neighbor" })
  const recipients = ["Case", "case", " Case "]
  const userIds = ["Case", "case", "Case", " Case ", "case"]
  await backend.run(async ({ db }) => {
    await db.patch(ownerId, { totalPurchasedNotifications: 9, totalCredits: 0, remainingCredits: 0 })
    await db.insert("members", { projectId: neighbor, developerUserId: "Case" })
  })
  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [reference, args = {}] = parameters
    return backend.action(reference, args)
  })

  const send = (ids: string[]) => POST(new NextRequest(endpoint, {
    method: "POST",
    headers: {
      "X-API-Key": sendKey,
      "X-Project-ID": projectId,
      "Idempotency-Key": "duplicate-recipients",
    },
    body: JSON.stringify({ ...payload, userIds: ids }),
  }))
  const response = await send(userIds)
  expect(response.status).toBe(200)
  const { notificationId } = await response.json()
  expect(await (await send(recipients)).json()).toMatchObject({ notificationId })
  expect((await send(["Case", "Case"])).status).toBe(409)

  const direct = await owner.action(api.notification.sendNotifications, { ...payload, userIds })
  expect(direct).toMatchObject({ delivery: "queued" })
  expect(await backend.mutation(internal.notification.createNotifications, {
    projectId,
    members: userIds,
    content: payload.content,
    subject: "send-limits-owner",
  })).toMatchObject({ projectId })

  await backend.run(async ({ db }) => {
    expect((await db.get(ownerId))?.notificationSent).toBe(9)
    const rows = await db.query("notifications").collect()
    expect(rows).toHaveLength(3)
    const outbox = await db.query("notificationOutbox").collect()
    expect(outbox.map((entry) => entry.userIds)).toEqual([recipients, recipients, recipients])
    for (const row of rows) {
      const links = await db.query("notificationMembers")
        .withIndex("by_notification", (q) => q.eq("notificationId", row._id)).collect()
      expect(links).toHaveLength(3)
      const members = await Promise.all(links.map((link) => db.get(link.memberId)))
      expect(members.map((member) => [member?.projectId, member?.developerUserId]))
        .toEqual(recipients.map((recipient) => [projectId, recipient]))
    }
    const scopedMembers = await db.query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect()
    expect(scopedMembers.map((member) => member.developerUserId)).toEqual(recipients)
  })
})
