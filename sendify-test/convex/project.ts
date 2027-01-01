import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { findOwner, getOwnedProject, requireOwnedProject, requireSubject } from "./projectAuthority";

function projectSummary(project: Doc<"projects">) {
  return { _id: project._id, name: project.name };
}

export const getAllProjects = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    const owner = identity && await findOwner(ctx, identity.subject);
    if (!owner) return [];

    const projects = await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .collect();
    return projects.map(projectSummary);
  },
});

export const createProject = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const owner = await findOwner(ctx, await requireSubject(ctx));
    if (!owner) throw new ConvexError({ code: "FORBIDDEN" });

    const projectId = await ctx.db.insert("projects", {
      ownerId: owner._id,
      name,
    });
    return { projectId };
  },
});

export const getProjectById = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    // An ID from the address bar can be malformed. Treat it as a missing project.
    const projectId = ctx.db.normalizeId("projects", args.projectId);
    const project = projectId && await getOwnedProject(ctx, projectId);
    if (!project) return null;

    const members = await ctx.db
      .query("members")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    return {
      project: projectSummary(project),
      members: members.map(({ _id, developerUserId }) => ({ _id, developerUserId })),
    };
  },
});

export const changeProjectName = mutation({
  args: { id: v.id("projects"), name: v.string() },
  handler: async (ctx, { id, name }) => {
    await requireOwnedProject(ctx, id);
    await ctx.db.patch(id, { name });
  },
});

export const deleteProject = mutation({
  args: { id: v.id("projects") },
  handler: async (ctx, { id }) => {
    await requireOwnedProject(ctx, id);
    await ctx.db.delete(id);
  },
});


// Run against isolated demo deployments after the new project functions are deployed.
export const removeRetiredProjectKeys = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const result = await ctx.db.query("projects").paginate({ cursor, numItems: 100 });
    let removed = 0;
    for (const project of result.page) {
      if (project.APIKEY !== undefined) {
        await ctx.db.patch(project._id, { APIKEY: undefined });
        removed += 1;
      }
    }
    return { removed, cursor: result.isDone ? null : result.continueCursor };
  },
});
