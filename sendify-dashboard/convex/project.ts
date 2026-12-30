import { paginationOptsValidator } from "convex/server"
import { ConvexError, v } from "convex/values"
import { action, internalMutation, mutation, query } from "./_generated/server"
import { getAuthenticatedOwner, getOwnedProject } from "./ownerIdentity"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { hashProjectSendKey, newProjectSendKey } from "./projectSendKey"
import { MAX_SEND_RECIPIENTS } from "../lib/validations"
import { getProjectSetupRecipient } from "../lib/project-setup-recipient"

const projectFields = v.object({
  _id: v.id("projects"),
  _creationTime: v.number(),
  name: v.string(),
})

function publicProject({ _id, _creationTime, name }: Doc<"projects">) {
  return { _id, _creationTime, name }
}

export const getAllProjects = query({
  args: {},
  returns: v.array(projectFields),
  handler: async (ctx) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return []

    const projects = await ctx.db.query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .collect()
    return projects.map(publicProject)
  },
})

export const createProject = mutation({
  args: { name: v.string() },
  returns: v.object({ projectId: v.id("projects") }),
  handler: async (ctx, args) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) throw new Error("Not authenticated")

    const existing = await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .take(owner.maxProjects)
    if (existing.length >= owner.maxProjects) {
      throw new Error(`Project limit reached (max ${owner.maxProjects}). Upgrade to create more.`)
    }

    const projectId = await ctx.db.insert("projects", {
      ownerId: owner._id,
      name: args.name,
    })

    return { projectId }
  },
})

export const getProjectById = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.null(), v.object({
    project: projectFields,
    sendKey: v.object({ configured: v.boolean(), version: v.number() }),
  })),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.projectId)
    if (!project) return null

    return {
      project: publicProject(project),
      sendKey: {
        configured: project.sendKeyHash !== undefined || project.APIKEY !== undefined,
        version: project.sendKeyVersion ?? 0,
      },
    }
  },
})

export const getProjectMembers = query({
  args: { projectId: v.id("projects"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { projectId, paginationOpts }) => {
    if (!(await getOwnedProject(ctx, projectId))) {
      return { page: [], isDone: true, continueCursor: "" }
    }

    const options = {
      ...paginationOpts,
      numItems: Math.max(1, Math.min(50, Math.floor(paginationOpts.numItems))),
      maximumRowsRead: 200,
    }
    return ctx.db.query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .filter((q) => q.neq(q.field("developerUserId"), getProjectSetupRecipient(projectId)))
      .paginate(options)
  },
})

export const getProjectBulkAudience = query({
  args: { projectId: v.id("projects") },
  returns: v.array(v.string()),
  handler: async (ctx, { projectId }) => {
    if (!(await getOwnedProject(ctx, projectId))) return []

    const setupRecipient = getProjectSetupRecipient(projectId)
    const maximum = MAX_SEND_RECIPIENTS + 1
    const audience = new Set<string>()
    let after: string | undefined
    while (audience.size < maximum) {
      const startAfter = after
      const limit = maximum - audience.size
      const batch = await ctx.db.query("members")
        .withIndex("by_project_and_recipient", (q) => {
          const scope = q.eq("projectId", projectId)
          return startAfter === undefined ? scope : scope.gt("developerUserId", startAfter)
        })
        .take(limit)

      for (const { developerUserId } of batch) {
        if (developerUserId !== setupRecipient) audience.add(developerUserId)
      }
      if (batch.length < limit) break

      // Skip any remaining legacy duplicates at the end of the last batch.
      after = batch.at(-1)!.developerUserId
    }

    return [...audience]
  },
})

export const issueSendKey = action({
  args: { projectId: v.id("projects"), expectedVersion: v.number() },
  returns: v.object({ apiKey: v.string() }),
  handler: async (ctx, { projectId, expectedVersion }): Promise<{ apiKey: string }> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new ConvexError("UNAUTHORIZED")

    const apiKey = newProjectSendKey()
    await ctx.runMutation(internal.project.storeSendKey, {
      projectId,
      expectedVersion,
      hash: await hashProjectSendKey(apiKey),
      subject: identity.subject,
    })
    return { apiKey }
  },
})

export const storeSendKey = internalMutation({
  args: {
    projectId: v.id("projects"),
    expectedVersion: v.number(),
    hash: v.string(),
    subject: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { projectId, expectedVersion, hash, subject }) => {
    const project = await ctx.db.get(projectId)
    const owner = project ? await ctx.db.get(project.ownerId) : null
    if (!project || owner?.clerkId !== subject) throw new ConvexError("UNAUTHORIZED")
    if ((project.sendKeyVersion ?? 0) !== expectedVersion) throw new ConvexError("CREDENTIAL_CHANGED")

    await ctx.db.patch(projectId, {
      APIKEY: undefined,
      sendKeyHash: hash,
      sendKeyVersion: expectedVersion + 1,
    })
    return null
  },
})

export const changeProjectName = mutation({
  args: { id: v.id("projects"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!(await getOwnedProject(ctx, args.id))) throw new Error("Project not found")
    await ctx.db.patch(args.id, { name: args.name })
    return null
  },
})

export const deleteProject = mutation({
  args: {
    id: v.id("projects"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!(await getOwnedProject(ctx, args.id))) throw new Error("Project not found")

    // Get all members
    const members = await ctx.db
      .query("members")
      .withIndex("by_projectId", (q: any) => q.eq("projectId", args.id))
      .collect()

    // Delete notification memberships
    for (const member of members) {
      const notificationMembers = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q: any) => q.eq("memberId", member._id))
        .collect()
      await Promise.all(notificationMembers.map((nm: any) => ctx.db.delete(nm._id)))
    }

    // Delete all members
    await Promise.all(members.map((m: any) => ctx.db.delete(m._id)))

    // Delete all notifications
    const notifications = await ctx.db
      .query("notifications")
      .filter((q: any) => q.eq(q.field("projectId"), args.id))
      .collect()
    await Promise.all(notifications.map((n: any) => ctx.db.delete(n._id)))

    const outbox = await ctx.db.query("notificationOutbox")
      .withIndex("by_project_and_intent", (q) => q.eq("projectId", args.id))
      .collect()
    await Promise.all(outbox.map((entry) => ctx.db.delete(entry._id)))

    // Delete the project
    await ctx.db.delete(args.id)
    return null
  },
})
