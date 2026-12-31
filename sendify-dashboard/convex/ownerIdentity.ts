import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

export async function getAuthenticatedOwner(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) return null

  return ctx.db
    .query("owners")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
    .first()
}

export async function getOwnedProject(ctx: QueryCtx, projectId: Id<"projects">) {
  const owner = await getAuthenticatedOwner(ctx)
  if (!owner) return null

  const project = await ctx.db.get(projectId)
  return project?.ownerId === owner._id && project.deletingAt === undefined ? project : null
}
