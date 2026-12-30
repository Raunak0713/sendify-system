import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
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
      APIKEY: crypto.randomUUID(),
    });
    return { projectId };
  },
});

export const getProjectById = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const project = await getOwnedProject(ctx, projectId);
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
