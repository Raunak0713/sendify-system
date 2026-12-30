import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { findOwner, requireSubject } from "./projectAuthority";

export const createOwner = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    profileImg: v.string(),
  },
  handler: async (ctx, profile) => {
    const subject = await requireSubject(ctx);
    const existingOwner = await findOwner(ctx, subject);
    if (existingOwner) return existingOwner._id;

    return ctx.db.insert("owners", { ...profile, clerkId: subject });
  },
});
