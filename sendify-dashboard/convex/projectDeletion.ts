import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalAction, internalMutation, mutation, query, type MutationCtx } from "./_generated/server"
import { getAuthenticatedOwner } from "./ownerIdentity"

const batchSize = 50
const recoveryDelayMs = 60_000
const batchArgs = { deletionId: v.id("projectDeletions"), revision: v.number() }

export async function startProjectDeletion(ctx: MutationCtx, projectId: Id<"projects">) {
  const owner = await getAuthenticatedOwner(ctx)
  const project = await ctx.db.get(projectId)
  const existing = await ctx.db.query("projectDeletions")
    .withIndex("by_project", (q) => q.eq("projectId", projectId)).unique()

  if (owner && existing?.ownerId === owner._id) return null
  if (!owner || project?.ownerId !== owner._id) throw new Error("Project not found")

  await ctx.db.patch(projectId, {
    deletingAt: Date.now(),
    APIKEY: undefined,
    sendKeyHash: undefined,
  })
  const deletionId = await ctx.db.insert("projectDeletions", {
    projectId,
    ownerId: owner._id,
    projectName: project.name,
    recordsRemoved: 0,
    revision: 0,
  })
  await removeBatch(ctx, { deletionId, projectId, recordsRemoved: 0, revision: 0 })
  return null
}

export const getRecent = query({
  args: {},
  handler: async (ctx) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return []

    const pending = await ctx.db.query("projectDeletions")
      .withIndex("by_owner_and_completed", (q) => q.eq("ownerId", owner._id).eq("completedAt", undefined))
      .order("desc").take(20)
    const recent = await ctx.db.query("projectDeletions")
      .withIndex("by_owner_and_completed", (q) => q.eq("ownerId", owner._id).gt("completedAt", Date.now() - 24 * 60 * 60 * 1000))
      .order("desc").take(3)

    return [...pending, ...recent].map(({ _id, projectName, recordsRemoved, completedAt, lastError }) => ({
      _id, projectName, recordsRemoved, completedAt, lastError,
    }))
  },
})

export const retry = mutation({
  args: { deletionId: v.id("projectDeletions") },
  returns: v.null(),
  handler: async (ctx, { deletionId }) => {
    const owner = await getAuthenticatedOwner(ctx)
    const deletion = await ctx.db.get(deletionId)
    if (!owner || deletion?.ownerId !== owner._id) throw new Error("Deletion not found")
    if (deletion.completedAt === undefined) {
      await scheduleBatch(ctx, deletionId, deletion.revision)
    }
    return null
  },
})

async function scheduleBatch(ctx: MutationCtx, deletionId: Id<"projectDeletions">, revision: number) {
  await ctx.scheduler.runAfter(0, internal.projectDeletion.runBatch, { deletionId, revision })
}

export const runBatch = internalAction({
  args: batchArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      return await ctx.runMutation(internal.projectDeletion.processBatch, args)
    } catch {
      return ctx.runMutation(internal.projectDeletion.recordFailure, args)
    }
  },
})

export const processBatch = internalMutation({
  args: batchArgs,
  returns: v.null(),
  handler: async (ctx, { deletionId, revision }) => {
    const deletion = await ctx.db.get(deletionId)
    if (deletion?.revision === revision && deletion.completedAt === undefined) {
      await removeBatch(ctx, { ...deletion, deletionId })
    }
    return null
  },
})

export const recordFailure = internalMutation({
  args: batchArgs,
  returns: v.null(),
  handler: async (ctx, { deletionId, revision }) => {
    const deletion = await ctx.db.get(deletionId)
    if (deletion?.revision === revision && deletion.completedAt === undefined) {
      await ctx.db.patch(deletionId, {
        revision: revision + 1,
        lastError: "batch_failed",
        nextBatchAt: Date.now() + recoveryDelayMs,
      })
    }
    return null
  },
})

export const recoverPending = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now()
    const pending = await ctx.db.query("projectDeletions")
      .withIndex("by_next_batch", (q) => q.gte("nextBatchAt", 0).lte("nextBatchAt", now))
      .take(batchSize)
    for (const deletion of pending) {
      await ctx.db.patch(deletion._id, { nextBatchAt: now + recoveryDelayMs })
      await scheduleBatch(ctx, deletion._id, deletion.revision)
    }
    return null
  },
})

async function removeBatch(
  ctx: MutationCtx,
  deletion: Pick<Doc<"projectDeletions">, "projectId" | "recordsRemoved" | "revision"> & {
    deletionId: Id<"projectDeletions">
  },
) {
  const { projectId, deletionId } = deletion
  let remaining = batchSize
  const remove = async (ids: Id<"notificationOutbox" | "notificationDismissalAudits" | "recipientSessions" |
    "notificationMembers" | "notifications" | "members" | "requestBudgets">[]) => {
    await Promise.all(ids.map((id) => ctx.db.delete(id)))
    remaining -= ids.length
  }

  await remove((await ctx.db.query("notificationOutbox")
    .withIndex("by_project_and_intent", (q) => q.eq("projectId", projectId))
    .take(remaining)).map(({ _id }) => _id))
  if (remaining > 0) {
    await remove((await ctx.db.query("recipientSessions")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(remaining)).map(({ _id }) => _id))
  }
  if (remaining > 0) {
    await remove((await ctx.db.query("notificationDismissalAudits")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(remaining)).map(({ _id }) => _id))
  }
  if (remaining > 0) {
    await remove((await ctx.db.query("notificationMembers")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(remaining)).map(({ _id }) => _id))
  }

  if (remaining > 0) {
    await remove((await ctx.db.query("requestBudgets")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(remaining)).map(({ _id }) => _id))
  }

  // Legacy links can lack a project ID. Drain each indexed reference before removing its parent.
  while (remaining > 0) {
    const notification = await ctx.db.query("notifications")
      .withIndex("by_project", (q) => q.eq("projectId", projectId)).first()
    if (!notification) break
    const links = await ctx.db.query("notificationMembers")
      .withIndex("by_notification", (q) => q.eq("notificationId", notification._id)).take(remaining)
    await remove(links.map(({ _id }) => _id))
    if (remaining > 0) await remove([notification._id])
  }
  while (remaining > 0) {
    const member = await ctx.db.query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId)).first()
    if (!member) break
    const links = await ctx.db.query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", member._id)).take(remaining)
    await remove(links.map(({ _id }) => _id))
    if (remaining > 0) await remove([member._id])
  }

  const recordsRemoved = deletion.recordsRemoved + batchSize - remaining
  const revision = deletion.revision + 1
  const now = Date.now()
  if (remaining > 0) {
    await ctx.db.delete(projectId)
    await ctx.db.patch(deletionId, {
      recordsRemoved: recordsRemoved + 1,
      revision,
      completedAt: now,
      nextBatchAt: undefined,
      lastError: undefined,
      projectName: undefined,
    })
    return
  }

  await ctx.db.patch(deletionId, {
    recordsRemoved,
    revision,
    nextBatchAt: now + recoveryDelayMs,
    lastError: undefined,
  })
  await scheduleBatch(ctx, deletionId, revision)
}
