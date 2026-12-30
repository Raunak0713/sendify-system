import { ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

type ProjectContext = QueryCtx | MutationCtx;

export async function findOwner(ctx: ProjectContext, subject: string) {
  return ctx.db
    .query("owners")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", subject))
    .first();
}

export async function requireSubject(ctx: ProjectContext) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError({ code: "UNAUTHENTICATED" });
  }
  return identity.subject;
}

async function findOwnedProject(ctx: ProjectContext, projectId: Id<"projects">, subject: string) {
  const owner = await findOwner(ctx, subject);
  const project = await ctx.db.get(projectId);
  return owner && project?.ownerId === owner._id ? project : null;
}

export async function getOwnedProject(ctx: ProjectContext, projectId: Id<"projects">) {
  const identity = await ctx.auth.getUserIdentity();
  return identity ? findOwnedProject(ctx, projectId, identity.subject) : null;
}

export async function requireOwnedProject(ctx: ProjectContext, projectId: Id<"projects">) {
  const project = await findOwnedProject(ctx, projectId, await requireSubject(ctx));
  if (!project) {
    throw new ConvexError({ code: "FORBIDDEN" });
  }
  return project;
}
