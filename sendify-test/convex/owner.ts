import { mutation } from "./_generated/server";
import { findOwner, requireSubject } from "./projectAuthority";

export const createOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const subject = await requireSubject(ctx);
    const existingOwner = await findOwner(ctx, subject);
    if (!existingOwner) return ctx.db.insert("owners", { clerkId: subject });

    const { _id, name, email, profileImg } = existingOwner;
    if (name !== undefined || email !== undefined || profileImg !== undefined) {
      await ctx.db.patch(_id, { name: undefined, email: undefined, profileImg: undefined });
    }
    return _id;
  },
});
