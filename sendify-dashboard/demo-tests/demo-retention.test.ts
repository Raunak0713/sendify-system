/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "../../sendify-test/convex/_generated/api"
import { DEMO_RETENTION_DAYS } from "../../sendify-test/convex/retention"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")
const dayMs = 86_400_000
const now = Date.parse("2026-12-30T12:00:00Z")
const cutoff = now - DEMO_RETENTION_DAYS * dayMs

const log = vi.spyOn(console, "info")

beforeEach(() => {
  vi.useFakeTimers({ now: cutoff - dayMs })
  log.mockReset()
})
afterEach(() => vi.useRealTimers())

async function setup() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  await owner.mutation(api.owner.createOwner, {})
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Fixture" })
  const send = (content: string, userIds: string[]) => owner.mutation(api.notification.createNotifications, {
    projectId, userIds, content, idempotencyKey: content.replaceAll(" ", "-"),
  })
  const sweep = async () => {
    const first = await backend.mutation(internal.retention.sweep, {})
    await backend.finishAllScheduledFunctions(vi.runAllTimers)
    return first
  }
  const stored = () => backend.run(async ({ db }) => ({
    notifications: (await db.query("notifications").collect()).map(({ content }) => content),
    links: (await db.query("notificationMembers").collect()).map(({ recipientSubject }) => recipientSubject),
    requests: (await db.query("demoSendRequests").collect()).map(({ idempotencyKey }) => idempotencyKey),
    members: (await db.query("members").collect()).map(({ developerUserId }) => developerUserId),
    quotas: (await db.query("demoSendQuotas").collect()).map(({ day }) => day),
    projects: (await db.query("projects").collect()).length,
    owners: (await db.query("owners").collect()).length,
  }))
  return { backend, owner, projectId, send, sweep, stored }
}

it("deletes each kind of record only after its own expiry", async () => {
  const { send, sweep, stored } = await setup()
  vi.setSystemTime(cutoff - 1_000)
  await send("Just expired", ["lapsed", "returning"])
  vi.setSystemTime(cutoff + 1_000)
  await send("Not yet expired", ["returning", "recent"])

  vi.setSystemTime(now)
  expect(await sweep()).toEqual({ notifications: 1, links: 2, sendRequests: 1, quotas: 1, members: 1, done: true })
  expect(log).toHaveBeenCalledWith("demo_retention", expect.objectContaining({ notifications: 1, done: true }))
  expect(await stored()).toEqual({
    notifications: ["Not yet expired"],
    links: ["returning", "recent"],
    requests: ["Not-yet-expired"],
    members: ["returning", "recent"],
    quotas: [],
    projects: 1,
    owners: 1,
  })

  vi.setSystemTime(now + 2_000)
  await sweep()
  expect(await stored()).toMatchObject({ notifications: [], links: [], requests: [], members: [], projects: 1, owners: 1 })
})

it("keeps today's send count and removes it when the UTC day ends", async () => {
  const { send, sweep, stored } = await setup()
  const midnight = Date.parse("2026-12-31T00:00:00Z")
  vi.setSystemTime(midnight - 1)
  await send("Before midnight", ["reader"])
  await sweep()
  expect((await stored()).quotas).toHaveLength(1)
  vi.setSystemTime(midnight)
  await sweep()
  expect(await stored()).toMatchObject({ quotas: [], notifications: ["Before midnight"], members: ["reader"] })
})

it("finishes a large backlog in batches, including data from a deleted project", async () => {
  const { backend, owner, projectId, sweep, stored } = await setup()
  await backend.run(async ({ db }) => {
    for (let index = 0; index < 101; index++) {
      const memberId = await db.insert("members", { projectId, developerUserId: `reader-${index}` })
      // One notification has more links than a batch. The others are more than a batch themselves.
      if (index === 0) {
        const notificationId = await db.insert("notifications", { projectId, content: "Many links" })
        for (let link = 0; link < 101; link++) await db.insert("notificationMembers", { notificationId, memberId })
      } else if (index <= 30) {
        const notificationId = await db.insert("notifications", { projectId, content: `Notice ${index}` })
        await db.insert("notificationMembers", { notificationId, memberId })
      }
    }
  })
  await owner.mutation(api.project.deleteProject, { id: projectId })

  vi.setSystemTime(now)
  expect(await sweep()).toMatchObject({ notifications: 24, links: 124, members: 0, done: false })
  expect(await stored()).toEqual({
    notifications: [], links: [], requests: [], members: [], quotas: [], projects: 0, owners: 1,
  })
  expect(log).toHaveBeenLastCalledWith("demo_retention", expect.objectContaining({ done: true }))
})
