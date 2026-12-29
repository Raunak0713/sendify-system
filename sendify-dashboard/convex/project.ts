import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { getAuthenticatedOwner, getOwnedProject } from "./ownerIdentity"

const projectFields = v.object({
  _id: v.id("projects"),
  _creationTime: v.number(),
  ownerId: v.id("owners"),
  name: v.string(),
  APIKEY: v.string(),
})

const memberFields = v.object({
  _id: v.id("members"),
  _creationTime: v.number(),
  projectId: v.id("projects"),
  developerUserId: v.string(),
})

export const getAllProjects = query({
  args: {},
  returns: v.array(projectFields),
  handler: async (ctx) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return []

    return ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .collect()
  },
})

export const createProject = mutation({
  args: { name: v.string() },
  returns: v.object({ projectId: v.id("projects"), apiKey: v.string() }),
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

    const apiKey = crypto.randomUUID()
    const projectId = await ctx.db.insert("projects", {
      ownerId: owner._id,
      name: args.name,
      APIKEY: apiKey,
    })

    return { projectId, apiKey }
  },
})

export const getProjectById = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.object({ project: projectFields, members: v.array(memberFields) }), v.null()),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.projectId)
    if (!project) return null

    const members = await ctx.db
      .query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .collect()

    return { project, members }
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

/**
 * Public query to verify an API key matches a project.
 * Does NOT require authentication — used by the API route for API-key auth.
 */
export const verifyApiKey = query({
  args: {
    projectId: v.id("projects"),
    apiKey: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId)
    if (!project) return false
    return project.APIKEY === args.apiKey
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

    // Delete the project
    await ctx.db.delete(args.id)
    return null
  },
})
