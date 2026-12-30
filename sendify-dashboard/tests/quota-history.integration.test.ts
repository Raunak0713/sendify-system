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
  await backend.mutation(internal.retention.sweep, {})
  await backend.mutation(internal.retention.sweep, {})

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

it("blocks access during bounded deletion, recovers an interrupted job, and leaves adjacent records intact", async () => {
  const { backend, owner, ownerId, projectId, neighbor, seedHistory } = await setup()
  const alreadyCleaned = await seedHistory(projectId, "Previously cleaned membership")
  const remaining = await seedHistory(projectId, "Legacy membership still present", true)
  const adjacent = await seedHistory(neighbor, "History to retain")
  const token = Buffer.alloc(32, 26).toString("base64url")
  const tokenDigest = createHash("sha256").update(token).digest("hex")
  const key = "deleting-project-fixture-key"
  await owner.mutation(api.recipientSession.createRecipientSession, {
    projectId, developerUserId: recipient, tokenDigest,
  })

  const { outboxId, pendingOutbox, neighborOutbox, adjacentSession, adjacentAudit } = await backend.run(async ({ db }) => {
    await db.patch(projectId, { APIKEY: key })
    await db.delete(alreadyCleaned.linkId)
    await db.delete(alreadyCleaned.memberId)
    await db.insert("notificationMembers", {
      projectId, notificationId: remaining.notificationId, memberId: alreadyCleaned.memberId,
    })
    await db.insert("notificationMembers", {
      notificationId: alreadyCleaned.notificationId, memberId: remaining.memberId,
    })
    await db.insert("notificationDismissalAudits", {
      projectId, memberId: remaining.memberId, actorOwnerId: ownerId, removedCount: 1,
    })
    const adjacentAudit = await db.insert("notificationDismissalAudits", {
      projectId: neighbor, memberId: adjacent.memberId, actorOwnerId: ownerId, removedCount: 1,
    })
    const adjacentSession = await db.insert("recipientSessions", {
      projectId: neighbor, developerUserId: recipient, tokenDigest: "neighbor", expiresAt: now + 10_000_000,
    })
    await db.insert("requestBudgets", {
      operation: "GET_NOTIFICATIONS", projectId: neighbor, actor: recipient, count: 1, resetAt: now + 60_000,
    })
    for (let i = 0; i < 50; i++) {
      await db.insert("notificationOutbox", {
        projectId, notificationId: remaining.notificationId, attempts: 0, userIds: [recipient],
      })
    }
    const entry = {
      projectId, notificationId: remaining.notificationId, attempts: 0, userIds: [recipient], nextAttemptAt: now,
    }
    const outboxId = await db.insert("notificationOutbox", entry)
    const pendingOutbox = await db.insert("notificationOutbox", entry)
    const neighborOutbox = await db.insert("notificationOutbox", {
      projectId: neighbor, notificationId: adjacent.notificationId, attempts: 0, userIds: [recipient],
    })
    return { outboxId, pendingOutbox, neighborOutbox, adjacentSession, adjacentAudit }
  })
  const claimed = await backend.mutation(internal.outbox.claim, { outboxId })
  if (!claimed) throw new Error("Expected an initial outbox claim")
  const publication = { outboxId, attempt: claimed.attempt, ...claimed.payload }
  const canPublish = () => backend.query(internal.outbox.isClaimedPublication, { publication, now })
  await expect(canPublish()).resolves.toBe(true)

  await expect(owner.mutation(api.project.deleteProject, { id: projectId })).resolves.toBeNull()
  await expect(owner.mutation(api.project.deleteProject, { id: projectId })).resolves.toBeNull()
  const [paused] = await owner.query(api.projectDeletion.getRecent, {})
  expect(paused).toMatchObject({ recordsRemoved: 50, projectName: "Primary project" })
  expect(paused).not.toHaveProperty("completedAt")
  await backend.run(async ({ db, scheduler }) => {
    const jobs = await db.system.query("_scheduled_functions").collect()
    const continuation = jobs.find((job) => job.name === "projectDeletion:runBatch")
    if (!continuation) throw new Error("Expected a scheduled deletion continuation")
    await scheduler.cancel(continuation._id)
    expect(await db.get(projectId)).toMatchObject({ deletingAt: now })
    expect(await db.get(outboxId)).toMatchObject({ projectId })
  })

  const send = { projectId, userIds: [recipient], content: "Send during deletion" }
  await expect(owner.action(api.notification.sendNotifications, send)).resolves.toEqual({ error: "UNAUTHORIZED" })
  await expect(backend.action(api.notification.sendNotifications, { ...send, apiKey: key }))
    .resolves.toEqual({ error: "UNAUTHORIZED" })
  await expect(owner.query(api.project.getProjectById, { projectId })).resolves.toBeNull()
  await expect(owner.query(api.project.getAllProjects, {})).resolves.toMatchObject([{ _id: neighbor }])
  await expect(owner.query(api.notification.getNotificationsByProject, { projectId })).resolves.toEqual([])
  await expect(backend.action(api.member.getNotifications, { recipientSessionToken: token })).resolves.toBeNull()
  await expect(backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken: token }))
    .resolves.toBeNull()
  await expect(owner.mutation(api.recipientSession.createRecipientSession, {
    projectId, developerUserId: recipient, tokenDigest,
  })).resolves.toBeNull()
  await expect(owner.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })).rejects.toThrow("UNAUTHORIZED")
  await expect(owner.mutation(api.member.deleteMember, { id: remaining.memberId })).rejects.toThrow("Access denied")
  await expect(backend.mutation(internal.outbox.claim, { outboxId: pendingOutbox })).resolves.toBeNull()
  await expect(canPublish()).resolves.toBe(false)
  await expect(backend.run(({ db }) => db.get(ownerId))).resolves.toMatchObject({ notificationSent: 0 })

  const { Convex } = globalThis as typeof globalThis & {
    Convex: { asyncSyscall: (operation: string, args: string) => Promise<string> }
  }
  const syscall = Convex.asyncSyscall
  let rejectDelete = true
  const fault = vi.spyOn(Convex, "asyncSyscall").mockImplementation((operation, args) => {
    if (operation === "1.0/remove" && rejectDelete) {
      rejectDelete = false
      return Promise.reject(new Error("Synthetic storage outage"))
    }
    return syscall(operation, args)
  })

  vi.setSystemTime(now + 60_000)
  try {
    await backend.mutation(internal.projectDeletion.recoverPending, {})
    await vi.advanceTimersByTimeAsync(1)
    await backend.finishInProgressScheduledFunctions()
    expect(rejectDelete).toBe(false)
  } finally {
    fault.mockRestore()
  }
  expect(await owner.query(api.projectDeletion.getRecent, {})).toMatchObject([
    { _id: paused!._id, recordsRemoved: 50, lastError: "batch_failed" },
  ])
  await expect(backend.query(api.projectDeletion.getRecent, {})).resolves.toEqual([])
  await expect(backend.mutation(api.projectDeletion.retry, { deletionId: paused!._id })).rejects.toThrow("Deletion not found")

  await Promise.all([
    owner.mutation(api.projectDeletion.retry, { deletionId: paused!._id }),
    owner.mutation(api.projectDeletion.retry, { deletionId: paused!._id }),
  ])
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  const [completed] = await owner.query(api.projectDeletion.getRecent, {})
  expect(completed).toMatchObject({ _id: paused!._id, recordsRemoved: 62, completedAt: expect.any(Number) })
  expect(completed).not.toHaveProperty("lastError")
  expect(completed).not.toHaveProperty("projectName")

  await expect(owner.mutation(api.project.deleteProject, { id: projectId })).resolves.toBeNull()
  await backend.run(async ({ db }) => {
    expect(await db.get(projectId)).toBeNull()
    expect(await db.query("notifications").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.notificationId, projectId: neighbor })])
    expect(await db.query("members").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.memberId, projectId: neighbor })])
    expect(await db.query("notificationMembers").collect())
      .toEqual([expect.objectContaining({ _id: adjacent.linkId, projectId: neighbor })])
    expect(await db.query("notificationOutbox").collect())
      .toEqual([expect.objectContaining({ _id: neighborOutbox, projectId: neighbor })])
    expect(await db.query("recipientSessions").collect())
      .toEqual([expect.objectContaining({ _id: adjacentSession, projectId: neighbor })])
    expect(await db.query("requestBudgets").collect())
      .toEqual([expect.objectContaining({ projectId: neighbor, actor: recipient })])
    expect(await db.query("notificationDismissalAudits").collect())
      .toEqual([expect.objectContaining({ _id: adjacentAudit, projectId: neighbor })])
  })
})
