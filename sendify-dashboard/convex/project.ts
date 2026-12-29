import { v } from "convex/values"
import { mutation, query } from "./_generated/server"

/**
 * Resolve the Clerk user ID from the auth context or an explicit fallback.
 */
async function resolveClerkId(ctx: any, explicitClerkId?: string): Promise<string | null> {
  const fromAuth = (await ctx.auth.getUserIdentity())?.subject
  return fromAuth || explicitClerkId || null
}

/**
 * Look up the owner record by Clerk ID. Throws if not found.
 */
async function getOwnerByClerkId(ctx: any, clerkId: string) {
  const user = await ctx.db
    .query("owners")
    .filter((q: any) => q.eq(q.field("clerkId"), clerkId))
    .first()
  if (!user) throw new Error("User not found. Complete onboarding first.")
  return user
}

export const getAllProjects = query({
  args: {
    clerkId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await resolveClerkId(ctx, args.clerkId)
    if (!identity) throw new Error("Not authenticated")
    const user = await getOwnerByClerkId(ctx, identity)
    const projects = await ctx.db
      .query("projects")
      .filter((q: any) => q.eq(q.field("ownerId"), user._id))
      .collect()
    return projects || []
  },
})

export const createProject = mutation({
  args: {
    name: v.string(),
    clerkId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await resolveClerkId(ctx, args.clerkId)
    if (!identity) throw new Error("Not authenticated")
    const user = await getOwnerByClerkId(ctx, identity)

    // Enforce project limit
    const existing = await ctx.db
      .query("projects")
      .filter((q: any) => q.eq(q.field("ownerId"), user._id))
      .collect()
    if (existing.length >= user.maxProjects) {
      throw new Error(`Project limit reached (max ${user.maxProjects}). Upgrade to create more.`)
    }

    const apiKey = crypto.randomUUID()
    const projectId = await ctx.db.insert("projects", {
      ownerId: user._id,
      name: args.name,
      APIKEY: apiKey,
    })

    return { projectId, apiKey }
  },
})

export const getProjectById = query({
  args: {
    projectId: v.id("projects"),
    clerkId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await resolveClerkId(ctx, args.clerkId)
    if (!identity) throw new Error("Not authenticated")
    const user = await getOwnerByClerkId(ctx, identity)

    const project = await ctx.db.get(args.projectId)
    if (!project) throw new Error("Project not found")
    if (project.ownerId !== user._id) throw new Error("Access denied")

    const members = await ctx.db
      .query("members")
      .withIndex("by_projectId", (q: any) => q.eq("projectId", args.projectId))
      .collect()

    return { project, members }
  },
})

export const changeProjectName = mutation({
  args: {
    id: v.id("projects"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = (await ctx.auth.getUserIdentity())?.subject
    if (!identity) throw new Error("Not authenticated")
    const user = await getOwnerByClerkId(ctx, identity)

    const project = await ctx.db.get(args.id)
    if (!project) throw new Error("Project not found")
    if (project.ownerId !== user._id) throw new Error("Access denied")

    await ctx.db.patch(args.id, { name: args.name })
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
  handler: async (ctx, args) => {
    const identity = (await ctx.auth.getUserIdentity())?.subject
    if (!identity) throw new Error("Not authenticated")
    const user = await getOwnerByClerkId(ctx, identity)

    const project = await ctx.db.get(args.id)
    if (!project) throw new Error("Project not found")
    if (project.ownerId !== user._id) throw new Error("Access denied")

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
  },
})
