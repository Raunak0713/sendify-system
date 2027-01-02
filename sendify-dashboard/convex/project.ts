import { paginationOptsValidator } from "convex/server"
import { ConvexError, v } from "convex/values"
import { action, internalMutation, mutation, query } from "./_generated/server"
import { getAuthenticatedOwner, getOwnedProject } from "./ownerIdentity"
import { startProjectDeletion } from "./projectDeletion"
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
    return projects.filter((project) => project.deletingAt === undefined).map(publicProject)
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

// Each count stops here, so one busy project cannot make the dashboard read its whole history.
export const PROJECT_STATS_LIMIT = 500

/** Totals for the records that the project still holds. Older history expires, as described in README.md. */
export const getProjectStats = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.null(), v.object({
    accepted: v.number(),
    acceptedIsPartial: v.boolean(),
    recipients: v.number(),
    recipientsIsPartial: v.boolean(),
    lastSentAt: v.optional(v.number()),
  })),
  handler: async (ctx, { projectId }) => {
    if (!(await getOwnedProject(ctx, projectId))) return null

    const notifications = await ctx.db.query("notifications")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .order("desc")
      .take(PROJECT_STATS_LIMIT + 1)
    // One extra row covers the setup recipient, which is not one of the project's own.
    const members = await ctx.db.query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .take(PROJECT_STATS_LIMIT + 2)
    const setupRecipient = getProjectSetupRecipient(projectId)
    const recipients = members.filter((member) => member.developerUserId !== setupRecipient).length

    return {
      accepted: notifications.slice(0, PROJECT_STATS_LIMIT)
        .reduce((total, { acceptedRecipientCount = 0 }) => total + acceptedRecipientCount, 0),
      acceptedIsPartial: notifications.length > PROJECT_STATS_LIMIT,
      recipients: Math.min(recipients, PROJECT_STATS_LIMIT),
      recipientsIsPartial: recipients > PROJECT_STATS_LIMIT,
      lastSentAt: notifications[0]?._creationTime,
    }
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
    if (!project || project.deletingAt !== undefined || owner?.clerkId !== subject) throw new ConvexError("UNAUTHORIZED")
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
  args: { id: v.id("projects"), name: v.string(), expectedName: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.id)
    if (!project) throw new Error("Project not found")
    // Refuse to replace a name that the caller hasn't seen.
    if (args.expectedName !== undefined && project.name !== args.expectedName) throw new ConvexError("NAME_CHANGED")
    await ctx.db.patch(args.id, { name: args.name })
    return null
  },
})

export const deleteProject = mutation({
  args: { id: v.id("projects") },
  returns: v.null(),
  handler: (ctx, { id }) => startProjectDeletion(ctx, id),
})
