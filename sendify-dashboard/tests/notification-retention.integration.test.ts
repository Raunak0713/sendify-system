// @vitest-environment node
/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import { NOTIFICATION_PAYLOAD_RETENTION_HOURS } from "../convex/retention"
import schema from "../convex/schema"
import { INACTIVE_USER_CLEANUP_HOURS } from "../lib/constants"

const modules = import.meta.glob("../convex/**/*.ts")
const now = Date.parse("2026-12-30T12:00:00Z")
const hourMs = 60 * 60 * 1000

afterEach(() => vi.useRealTimers())

async function setup() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "retention-owner" })
  await owner.mutation(api.owner.createOwner, {
    name: "Retention fixture", email: "retention@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Retention project" })
  const { projectId: neighbor } = await owner.mutation(api.project.createProject, { name: "Neighbor" })
  const sweep = () => backend.mutation(internal.retention.sweep, {})
  return { backend, owner, projectId, neighbor, sweep }
}

it("expires memberships and payloads on independent clocks", async () => {
  const inactiveCutoff = now - INACTIVE_USER_CLEANUP_HOURS * hourMs
  const payloadCutoff = now - NOTIFICATION_PAYLOAD_RETENTION_HOURS * hourMs
  vi.useFakeTimers({ now: payloadCutoff - 120_000 })
  const { backend, projectId, neighbor, sweep } = await setup()

  vi.setSystemTime(payloadCutoff - 60_000)
  const oldPayload = await backend.run(({ db }) => db.insert("notifications", {
    projectId, content: "Payload past retention",
  }))
  vi.setSystemTime(payloadCutoff)
  const boundaryPayload = await backend.run(({ db }) => db.insert("notifications", {
    projectId: neighbor, content: "Payload at the cutoff",
  }))
  vi.setSystemTime(inactiveCutoff - 60_000)
  const { inactive, retainedPayload } = await backend.run(async ({ db }) => {
    const inactive = await db.insert("members", { projectId, developerUserId: "inactive" })
    const retainedPayload = await db.insert("notifications", { projectId, content: "Retained without members" })
    for (let i = 0; i < 101; i++) {
      await db.insert("notificationMembers", { projectId, memberId: inactive, notificationId: retainedPayload })
    }
    return { inactive, retainedPayload }
  })
  vi.setSystemTime(now)
  const active = await backend.run(async ({ db }) => {
    const memberId = await db.insert("members", {
      projectId, developerUserId: "active", lastNotificationAt: now,
    })
    await db.insert("notificationMembers", { projectId, memberId, notificationId: oldPayload })
    return memberId
  })

  await expect(sweep()).resolves.toMatchObject({
    initializedMembers: 1, deletedMembers: 0, deletedPayloads: 1, deletedLinks: 101,
  })
  await backend.run(async ({ db }) => {
    expect(await db.get(inactive)).not.toBeNull()
    expect(await db.query("notificationMembers").withIndex("by_member", (q) => q.eq("memberId", inactive)).collect())
      .toHaveLength(1)
  })

  // No in-memory job state is required between cron invocations.
  await expect(sweep()).resolves.toMatchObject({
    deletedMembers: 1, deletedPayloads: 0, deletedLinks: 1,
  })
  await backend.run(async ({ db }) => {
    expect(await db.get(inactive)).toBeNull()
    expect(await db.get(oldPayload)).toBeNull()
    expect(await db.get(active)).not.toBeNull()
    expect(await db.get(retainedPayload)).not.toBeNull()
    expect(await db.get(boundaryPayload)).toMatchObject({ projectId: neighbor })
  })
})

it("resumes orphan reconciliation and schedules cleanup after explicit removal", async () => {
  vi.useFakeTimers({ now })
  const { backend, owner, projectId, neighbor, sweep } = await setup()
  const { removed, orphan, stillValid } = await backend.run(async ({ db }) => {
    const stillValid = await db.insert("members", {
      projectId: neighbor, developerUserId: "valid", lastNotificationAt: now,
    })
    const neighborPayload = await db.insert("notifications", { projectId: neighbor, content: "Neighbor history" })
    for (let i = 0; i < 101; i++) {
      await db.insert("notificationMembers", { projectId: neighbor, memberId: stillValid, notificationId: neighborPayload })
    }
    const payload = await db.insert("notifications", { projectId, content: "Removed history" })
    const legacyMember = await db.insert("members", { projectId, developerUserId: "legacy" })
    const orphan = await db.insert("notificationMembers", { projectId, memberId: legacyMember, notificationId: payload })
    await db.delete(legacyMember)
    const removed = await db.insert("members", { projectId, developerUserId: "remove-now" })
    await db.insert("notificationMembers", { projectId, memberId: removed, notificationId: payload })
    return { removed, orphan, stillValid }
  })

  await expect(sweep()).resolves.toMatchObject({ deletedOrphanLinks: 0 })
  await backend.run(async ({ db }) => {
    expect(await db.query("retentionProgress").first()).toMatchObject({ orphanCursor: expect.any(String) })
    expect(await db.get(orphan)).not.toBeNull()
  })
  await expect(sweep()).resolves.toMatchObject({ deletedOrphanLinks: 1 })
  await owner.mutation(api.member.deleteMember, { id: removed })
  await backend.finishAllScheduledFunctions(vi.runAllTimers)
  await backend.run(async ({ db }) => {
    expect(await db.get(removed)).toBeNull()
    expect(await db.get(orphan)).toBeNull()
    expect(await db.query("notificationMembers").withIndex("by_member", (q) => q.eq("memberId", removed)).collect())
      .toEqual([])
    expect(await db.query("notificationMembers").withIndex("by_member", (q) => q.eq("memberId", stillValid)).collect())
      .toHaveLength(101)
    expect(await db.query("retentionProgress").first()).toMatchObject({ orphanCursor: null })
  })
})
