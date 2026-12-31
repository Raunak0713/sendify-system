// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")
const externalId = "synthetic-shared-recipient"
const firstToken = Buffer.alloc(32, 11).toString("base64url")
const secondToken = Buffer.alloc(32, 12).toString("base64url")

async function setup() {
  const backend = convexTest(schema, modules)
  const first = backend.withIdentity({ subject: "scope-owner-a" })
  const second = backend.withIdentity({ subject: "scope-owner-b" })
  const projects = await backend.run(async (ctx) => {
    const projectIds = []
    for (const subject of ["scope-owner-a", "scope-owner-b"]) {
      const ownerId = await ctx.db.insert("owners", {
        name: subject,
        email: `${subject}@example.test`,
        clerkId: subject,
        profileImg: "",
        totalCredits: 10,
        remainingCredits: 10,
        maxProjects: 3,
        totalNotifications: 0,
        notificationSent: 0,
      })
      projectIds.push(await ctx.db.insert("projects", { ownerId, name: subject, APIKEY: `${subject}-synthetic` }))
    }
    return projectIds
  })
  const [firstProject, secondProject] = projects
  if (!firstProject || !secondProject) throw new Error("Scope fixture failed to create projects")

  for (const [actor, projectId, token] of [
    [first, firstProject, firstToken],
    [second, secondProject, secondToken],
  ] as const) {
    const tokenDigest = createHash("sha256").update(token).digest("hex")
    await actor.mutation(api.recipientSession.createRecipientSession, {
      projectId,
      developerUserId: externalId,
      tokenDigest,
    })
  }

  return { backend, first, second, firstProject, secondProject }
}

describe("project-scoped recipients", () => {
  afterEach(() => vi.useRealTimers())

  it("sends, reads, and dismisses independently when projects reuse an external ID", async () => {
    vi.useFakeTimers()
    const { backend, first, firstProject, secondProject } = await setup()
    const firstSend = await backend.mutation(internal.notification.createNotifications, {
      subject: "scope-owner-a",
      projectId: firstProject,
      members: [externalId],
      content: "First project only",
    })
    const secondSend = await backend.mutation(internal.notification.createNotifications, {
      subject: "scope-owner-b",
      projectId: secondProject,
      members: [externalId],
      content: "Second project only",
    })

    await vi.advanceTimersByTimeAsync(1)
    await backend.finishInProgressScheduledFunctions()

    if ("error" in firstSend || "error" in secondSend) throw new Error("Fixture send failed")
    const { notificationId: firstId } = firstSend
    const { notificationId: secondId } = secondSend

    await backend.run(async (ctx) => {
      for (const [notificationId, projectId] of [
        [firstId, firstProject],
        [secondId, secondProject],
      ] as const) {
        const member = await ctx.db
          .query("members")
          .withIndex("by_project_and_recipient", (q) => q.eq("projectId", projectId).eq("developerUserId", externalId))
          .unique()
        const link = await ctx.db
          .query("notificationMembers")
          .withIndex("by_notification", (q) => q.eq("notificationId", notificationId))
          .unique()
        expect(link).toMatchObject({ projectId, memberId: member?._id })
      }
    })

    const page = () => first.query(api.notification.getNotificationPageByProject, {
      projectId: firstProject, paginationOpts: { cursor: null, numItems: 25 },
    })
    const byReference = () => first.query(api.notification.getNotificationByProjectReference, {
      projectId: firstProject, reference: firstId,
    })
    const accepted = { _id: firstId, acceptedRecipientCount: 1, recipientCount: 1 }
    expect((await page()).page).toEqual([expect.objectContaining(accepted)])
    await expect(byReference()).resolves.toMatchObject(accepted)

    const history = (recipientSessionToken: string) =>
      backend.action(api.member.getNotifications, { recipientSessionToken })
    expect((await history(firstToken))?.map((notification) => notification._id)).toEqual([firstId])
    expect((await history(secondToken))?.map((notification) => notification._id)).toEqual([secondId])

    await backend.mutation(api.notification.deleteNotificationForMember, {
      notificationId: firstId,
      recipientSessionToken: secondToken,
    })
    expect((await history(firstToken))?.map((notification) => notification._id)).toEqual([firstId])

    await backend.mutation(api.notification.deleteNotificationForMember, {
      notificationId: firstId,
      recipientSessionToken: firstToken,
    })
    expect(await history(firstToken)).toEqual([])
    expect((await page()).page).toEqual([expect.objectContaining(accepted)])
    await expect(byReference()).resolves.toMatchObject(accepted)
    expect((await history(secondToken))?.map((notification) => notification._id)).toEqual([secondId])
    await backend.run(async (ctx) => {
      const links = (notificationId: typeof firstId) =>
        ctx.db
          .query("notificationMembers")
          .withIndex("by_notification", (q) => q.eq("notificationId", notificationId))
          .collect()
      expect(await links(firstId)).toEqual([])
      expect(await links(secondId)).toHaveLength(1)
    })
  })

  it("reconciles verified legacy links, quarantines ambiguity and orphans, and is repeatable", async () => {
    const { backend, first, firstProject, secondProject } = await setup()
    const { notificationId, verifiedLink, mismatchedLink, orphanLink, wrongRecordedScope } = await backend.run(
      async (ctx) => {
        const firstMember = await ctx.db.insert("members", { projectId: firstProject, developerUserId: externalId })
        const secondMember = await ctx.db.insert("members", { projectId: secondProject, developerUserId: externalId })
        const removedMember = await ctx.db.insert("members", { projectId: firstProject, developerUserId: "removed" })
        const notificationId = await ctx.db.insert("notifications", { projectId: firstProject, content: "Legacy" })
        const verifiedLink = await ctx.db.insert("notificationMembers", { notificationId, memberId: firstMember })
        const mismatchedLink = await ctx.db.insert("notificationMembers", { notificationId, memberId: secondMember })
        const orphanLink = await ctx.db.insert("notificationMembers", { notificationId, memberId: removedMember })
        const wrongRecordedScope = await ctx.db.insert("notificationMembers", {
          notificationId,
          memberId: firstMember,
          projectId: secondProject,
        })
        await ctx.db.delete(removedMember)
        return { notificationId, verifiedLink, mismatchedLink, orphanLink, wrongRecordedScope }
      },
    )

    const legacy = { _id: notificationId, projectId: firstProject, content: "Legacy" }
    const assertLegacyAudienceUnknown = async () => {
      const { page: [row] } = await first.query(api.notification.getNotificationPageByProject, {
        projectId: firstProject, paginationOpts: { cursor: null, numItems: 25 },
      })
      const matched = await first.query(api.notification.getNotificationByProjectReference, {
        projectId: firstProject, reference: notificationId,
      })
      expect(row).toMatchObject(legacy)
      expect(matched).toEqual(row)
      expect(row).not.toHaveProperty("acceptedRecipientCount")
      expect(row).not.toHaveProperty("recipientCount")
    }
    await assertLegacyAudienceUnknown()
    const originalHistory = () => first.query(api.notification.getNotificationsByProject, {
      projectId: firstProject,
    })
    await expect(originalHistory()).resolves.toEqual([expect.objectContaining({ ...legacy, recipientCount: 1 })])

    const runReconciliation = (dryRun: boolean) =>
      backend.mutation(internal.migrations.reconcileNotificationRecipients, { cursor: null, dryRun })

    expect(await runReconciliation(true)).toMatchObject({ isDone: true, verified: 1, quarantined: 3, unchanged: 0 })

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(verifiedLink)).not.toHaveProperty("projectId")
      expect(await ctx.db.get(mismatchedLink)).not.toHaveProperty("quarantineReason")
    })

    expect(await runReconciliation(false)).toMatchObject({ isDone: true, verified: 1, quarantined: 3, unchanged: 0 })
    expect(await runReconciliation(false)).toMatchObject({ isDone: true, verified: 0, quarantined: 0, unchanged: 4 })

    await backend.run(async (ctx) => {
      expect(await ctx.db.get(verifiedLink)).toMatchObject({ projectId: firstProject })
      expect(await ctx.db.get(mismatchedLink)).toMatchObject({ quarantineReason: "project_mismatch" })
      expect(await ctx.db.get(orphanLink)).toMatchObject({ quarantineReason: "missing_reference" })
      expect(await ctx.db.get(wrongRecordedScope)).toMatchObject({ quarantineReason: "project_mismatch" })
    })

    expect(
      (await backend.action(api.member.getNotifications, { recipientSessionToken: firstToken }))?.map(
        (notification) => notification._id,
      ),
    ).toEqual([notificationId])
    expect(await backend.action(api.member.getNotifications, { recipientSessionToken: secondToken })).toEqual([])
    await backend.mutation(api.notification.deleteNotificationForMember, {
      notificationId,
      recipientSessionToken: firstToken,
    })
    expect(await backend.action(api.member.getNotifications, { recipientSessionToken: firstToken })).toEqual([])
    await assertLegacyAudienceUnknown()
    await expect(originalHistory()).resolves.toEqual([expect.objectContaining({ ...legacy, recipientCount: 0 })])
  })

  it("resumes a reconciliation past the first batch", async () => {
    const { backend, firstProject } = await setup()
    await backend.run(async (ctx) => {
      const memberId = await ctx.db.insert("members", { projectId: firstProject, developerUserId: externalId })
      for (let index = 0; index < 101; index++) {
        const notificationId = await ctx.db.insert("notifications", {
          projectId: firstProject,
          content: "Batch fixture",
        })
        await ctx.db.insert("notificationMembers", { notificationId, memberId })
      }
    })

    const firstPage = await backend.mutation(internal.migrations.reconcileNotificationRecipients, {
      cursor: null,
      dryRun: false,
    })
    expect(firstPage).toMatchObject({ verified: 100, isDone: false })
    const secondPage = await backend.mutation(internal.migrations.reconcileNotificationRecipients, {
      cursor: firstPage.continueCursor,
      dryRun: false,
    })
    expect(secondPage).toMatchObject({ verified: 1, isDone: true })
  })
})
