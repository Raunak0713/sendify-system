// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"
import { INACTIVE_USER_CLEANUP_HOURS } from "../lib/constants"

const modules = import.meta.glob("../convex/**/*.ts")
const now = Date.parse("2026-03-01T12:00:00Z")
const recipient = "history-fixture-recipient"

beforeEach(() => vi.useFakeTimers({ now }))
afterEach(() => vi.useRealTimers())

async function setup() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "quota-history-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Quota and history fixture", email: "quota-history@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Primary project" })
  const { projectId: neighbor } = await owner.mutation(api.project.createProject, { name: "Neighboring project" })

  async function seedHistory(project: Id<"projects">, content: string, legacy = false, linkAt?: number) {
    return backend.run(async ({ db }) => {
      const memberId = await db.insert("members", { projectId: project, developerUserId: recipient })
      const notificationId = await db.insert("notifications", { projectId: project, content })
      if (linkAt !== undefined) vi.setSystemTime(linkAt)
      const linkId = await db.insert("notificationMembers", legacy
        ? { notificationId, memberId }
        : { notificationId, memberId, projectId: project },
      )
      return { memberId, notificationId, linkId }
    })
  }

  return { backend, owner, ownerId, projectId, neighbor, seedHistory }
}

it("does not exceed shared owner quota when two projects send concurrently", async () => {
  const { backend, owner, ownerId, projectId, neighbor } = await setup()
  await expect(owner.query(api.notification.getNotificationsByProject, { projectId })).resolves.toEqual([])
  await backend.run(({ db }) => db.patch(ownerId, {
    totalCredits: 1,
    totalNotifications: 100,
    notificationSent: 98,
  }))

  const content = "Competing for the last two notifications"
  const userIds = [recipient, "quota-fixture-second-recipient"]
  const outcomes = await Promise.all([projectId, neighbor].map((destination) =>
    owner.action(api.notification.sendNotifications, {
      projectId: destination, userIds, content,
    }),
  ))
  expect(outcomes.filter((outcome) => "error" in outcome)).toEqual([{ error: "SEND_LIMIT" }])
  const accepted = outcomes.find((outcome) => !("error" in outcome))
  expect(accepted).toMatchObject({ delivery: "queued" })
  if (!accepted || "error" in accepted) throw new Error("Expected one accepted send")
  const rejectedProject = accepted.projectId === projectId ? neighbor : projectId

  await expect(owner.query(api.notification.getNotificationsByProject, { projectId: rejectedProject }))
    .resolves.toEqual([])
  await expect(owner.query(api.notification.getNotificationsByProject, { projectId: accepted.projectId }))
    .resolves.toEqual([expect.objectContaining({ _id: accepted.notificationId, content, recipientCount: 2 })])
  await backend.run(async ({ db }) => {
    expect(await db.get(ownerId)).toMatchObject({ notificationSent: 100, remainingCredits: 0 })
    expect(await db.query("members").collect()).toEqual(userIds.map((developerUserId) =>
      expect.objectContaining({ projectId: accepted.projectId, developerUserId }),
    ))
    expect(await db.query("notificationMembers").collect()).toEqual(userIds.map(() =>
      expect.objectContaining({ projectId: accepted.projectId, notificationId: accepted.notificationId }),
    ))
    expect(await db.query("notificationOutbox").collect()).toEqual([
      expect.objectContaining({ projectId: accepted.projectId, notificationId: accepted.notificationId, userIds }),
    ])
  })
})

it("expires links older than the cutoff while retaining history at the boundary and in the adjacent project", async () => {
  const cutoff = now - INACTIVE_USER_CLEANUP_HOURS * 60 * 60 * 1_000
  vi.setSystemTime(cutoff - 2_000)
  const { backend, owner, projectId, neighbor, seedHistory } = await setup()
  const expired = await seedHistory(projectId, "Expired history", false, cutoff - 2)
  const boundary = await seedHistory(projectId, "Boundary history", true, cutoff)
  const active = await seedHistory(neighbor, "Neighbor history", false, cutoff + 2)
  vi.setSystemTime(now)
  await backend.run(async ({ db }) => {
    const removed = await db.insert("members", { projectId: neighbor, developerUserId: "removed-fixture-member" })
    await db.insert("notificationMembers", { notificationId: active.notificationId, memberId: removed })
    await db.delete(removed)
  })

  const reconcile = () => backend.mutation(internal.migrations.reconcileNotificationRecipients, {
    cursor: null, dryRun: false,
  })
  await expect(reconcile()).resolves.toMatchObject({ verified: 1, quarantined: 1 })
  await expect(reconcile()).resolves.toMatchObject({ verified: 0, quarantined: 0 })
  await backend.mutation(internal.member.deleteInactiveUsers, {})
  await backend.mutation(internal.member.deleteInactiveUsers, {})

  await backend.run(async ({ db }) => {
    expect(await db.get(expired.memberId)).toBeNull()
    expect(await db.get(expired.linkId)).toBeNull()
    expect(await db.get(expired.notificationId)).toMatchObject({ projectId })
    expect(await db.get(boundary.memberId)).not.toBeNull()
    expect(await db.get(boundary.linkId)).toMatchObject({ projectId, _creationTime: cutoff })
    expect(await db.get(active.memberId)).not.toBeNull()
    expect(await db.get(active.linkId)).toMatchObject({ projectId: neighbor })
  })

  const token = Buffer.alloc(32, 22).toString("base64url")
  const tokenDigest = createHash("sha256").update(token).digest("hex")
  const expiresAt = await owner.mutation(api.recipientSession.createRecipientSession, {
    projectId, developerUserId: recipient, tokenDigest,
  })
  if (!expiresAt) throw new Error("Expected an expiry for the synthetic session")
  const history = () => backend.action(api.member.getNotifications, { recipientSessionToken: token })
  await expect(history()).resolves.toEqual([expect.objectContaining({ _id: boundary.notificationId })])
  vi.setSystemTime(expiresAt)
  await expect(history()).resolves.toBeNull()

  await expect(owner.query(api.notification.getNotificationsByProject, { projectId: neighbor }))
    .resolves.toEqual([expect.objectContaining({ _id: active.notificationId, recipientCount: 1 })])
})

it("removes remaining project records from a partially cleaned fixture without changing a neighboring project", async () => {
  const { backend, owner, projectId, neighbor, seedHistory } = await setup()
  const alreadyCleaned = await seedHistory(projectId, "Previously cleaned membership")
  const remaining = await seedHistory(projectId, "Membership still present", true)
  const adjacent = await seedHistory(neighbor, "History to retain")
  const outboxIds = await backend.run(async ({ db }) => {
    await db.delete(alreadyCleaned.linkId)
    await db.delete(alreadyCleaned.memberId)
    return Promise.all([remaining, adjacent].map(({ notificationId }, index) =>
      db.insert("notificationOutbox", {
        projectId: index === 0 ? projectId : neighbor, notificationId, attempts: 0, userIds: [recipient],
      }),
    ))
  })

  await expect(owner.mutation(api.project.deleteProject, { id: projectId })).resolves.toBeNull()
  // Simulate a retry after a successful response was lost.
  await expect(owner.mutation(api.project.deleteProject, { id: projectId })).rejects.toThrow("Project not found")

  await backend.run(async ({ db }) => {
    expect(await db.get(projectId)).toBeNull()
    expect(await db.query("notifications").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.notificationId, projectId: neighbor })])
    expect(await db.query("members").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.memberId, projectId: neighbor })])
    expect(await db.query("notificationMembers").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.linkId, projectId: neighbor })])
    expect(await db.query("notificationOutbox").collect())
      .toEqual([expect.objectContaining({ _id: outboxIds[1], projectId: neighbor })])
  })
})
