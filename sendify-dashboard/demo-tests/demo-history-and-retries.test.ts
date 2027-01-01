/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

async function setup() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  await owner.mutation(api.owner.createOwner, {})
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Fixture" })
  const send = (content: string, extra: { idempotencyKey?: string; userIds?: string[] } = {}) =>
    owner.mutation(api.notification.createNotifications, { projectId, userIds: ["fixture-reader"], content, ...extra })
  return { backend, owner, projectId, send }
}

it("pages history in a stable order while new notifications arrive", async () => {
  const { backend, projectId, send } = await setup()
  const sent: string[] = []
  for (let index = 0; index < 7; index++) sent.push((await send(`Notice ${index}`)).notificationId)
  const reader = backend.withIdentity({ subject: "fixture-reader" })
  const page = (cursor?: string) => reader.query(api.member.getNotifications, { projectId, limit: 3, cursor })

  const first = await page()
  await send("Arrived between pages")
  const second = await page(first.nextCursor ?? undefined)
  const third = await page(second.nextCursor ?? undefined)
  const rows = [first, second, third].flatMap(({ notifications }) => notifications)
  expect(rows.map(({ _id }) => _id)).toEqual([...sent].reverse())
  expect(third.nextCursor).toBeNull()
  for (const { _id, _creationTime } of rows) {
    expect((await backend.run(({ db }) => db.get(_id)))?._creationTime).toBe(_creationTime)
  }

  for (const input of [{ cursor: "not-a-cursor" }, { limit: 0 }, { limit: 201 }, { limit: 1.5 }]) {
    await expect(reader.query(api.member.getNotifications, { projectId, ...input })).rejects.toThrow("INVALID_HISTORY")
  }
})

it("accepts a retried request once and refuses its key for a different send", async () => {
  const { backend, projectId, send } = await setup()
  const accepted = await send("Retry me", { idempotencyKey: "fixture-request" })
  expect(await send("Retry me", { idempotencyKey: "fixture-request" })).toEqual(accepted)
  await expect(send("Another message", { idempotencyKey: "fixture-request" })).rejects.toThrow("IDEMPOTENCY_CONFLICT")
  await expect(send("Retry me", { idempotencyKey: "fixture-request", userIds: ["someone-else"] }))
    .rejects.toThrow("IDEMPOTENCY_CONFLICT")
  await expect(send("Retry me", { idempotencyKey: "spaces are invalid" })).rejects.toThrow("INVALID_SEND")

  const state = await backend.run(async ({ db }) => ({
    notifications: await db.query("notifications").collect(),
    links: await db.query("notificationMembers").collect(),
    quotas: await db.query("demoSendQuotas").collect(),
  }))
  expect(state.notifications).toHaveLength(1)
  expect(state.links).toHaveLength(1)
  expect(state.quotas).toMatchObject([{ recipientsSent: 1 }])
  const reader = backend.withIdentity({ subject: "fixture-reader" })
  expect((await reader.query(api.member.getNotifications, { projectId })).notifications)
    .toMatchObject([{ _id: accepted.notificationId }])
})

it("shows each of two recipients only their own sample and resets one inbox at a time", async () => {
  const { backend, projectId, send } = await setup()
  await send("For the first reader", { userIds: ["reader-one"] })
  await send("For the second reader", { userIds: ["reader-two"] })
  const inbox = async (subject: string) => {
    const reader = backend.withIdentity({ subject })
    return (await reader.query(api.member.getNotifications, { projectId })).notifications.map(({ content }) => content)
  }
  expect(await inbox("reader-one")).toEqual(["For the first reader"])
  expect(await inbox("reader-two")).toEqual(["For the second reader"])

  await expect(backend.mutation(api.member.resetInbox, { projectId })).rejects.toThrow("Unauthorized")
  expect(await backend.withIdentity({ subject: "reader-one" }).mutation(api.member.resetInbox, { projectId })).toEqual({ done: true })
  expect(await inbox("reader-one")).toEqual([])
  expect(await inbox("reader-two")).toEqual(["For the second reader"])
})

it("stores only the verified identity and clears profile data from older owner records", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner", name: "Fixture", email: "fixture@example.test" })
  const legacyId = await backend.run(({ db }) => db.insert("owners", {
    clerkId: "fixture-owner", name: "Supplied name", email: "supplied@example.test", profileImg: "supplied",
  }))
  expect(await owner.mutation(api.owner.createOwner, {})).toBe(legacyId)
  await backend.withIdentity({ subject: "new-owner", email: "new@example.test" }).mutation(api.owner.createOwner, {})
  const supplied = { clerkId: "new-owner", email: "forged@example.test" }
  await expect(owner.mutation(api.owner.createOwner, supplied as unknown as Record<string, never>)).rejects.toThrow()

  const owners = await backend.run(({ db }) => db.query("owners").collect())
  expect(owners.map(({ _id, _creationTime, ...fields }) => fields)).toEqual([{ clerkId: "fixture-owner" }, { clerkId: "new-owner" }])
})
