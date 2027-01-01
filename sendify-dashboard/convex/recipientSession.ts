import { ConvexError, v } from "convex/values"
import { internal } from "./_generated/api"
import { internalMutation, mutation, type QueryCtx } from "./_generated/server"
import { getOwnedProject } from "./ownerIdentity"
import { MAX_RECIPIENT_ID_LENGTH } from "../lib/constants"

import { consumeBudget, enforceBudget } from "./requestLimits"

const SESSION_LIFETIME_MS = 60 * 60 * 1000
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const DIGEST_PATTERN = /^[0-9a-f]{64}$/

export async function getRecipientSession(ctx: QueryCtx, token: string, now = Date.now()) {
  if (!TOKEN_PATTERN.test(token)) return null

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  const tokenDigest = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  const session = await ctx.db
    .query("recipientSessions")
    .withIndex("by_digest", (q) => q.eq("tokenDigest", tokenDigest))
    .unique()

  if (!session || session.expiresAt <= now || session.revokedAt !== undefined) return null
  const project = await ctx.db.get(session.projectId)
  if (!project || project.deletingAt !== undefined) return null
  return session
}

export const createRecipientSession = mutation({
  args: {
    projectId: v.id("projects"),
    developerUserId: v.string(),
    tokenDigest: v.string(),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.projectId)
    if (!project) return null
    if (!args.developerUserId.trim() || args.developerUserId.length > MAX_RECIPIENT_ID_LENGTH || !DIGEST_PATTERN.test(args.tokenDigest)) {
      throw new ConvexError("INVALID_RECIPIENT_SESSION")
    }
    const existing = await ctx.db
      .query("recipientSessions")
      .withIndex("by_digest", (q) => q.eq("tokenDigest", args.tokenDigest))
      .unique()
    if (existing) throw new ConvexError("RECIPIENT_SESSION_ALREADY_EXISTS")

    enforceBudget(await consumeBudget(ctx, "CREATE_RECIPIENT_SESSION", project.ownerId, project._id))
    const expiresAt = Date.now() + SESSION_LIFETIME_MS
    const sessionId = await ctx.db.insert("recipientSessions", { ...args, expiresAt })
    await ctx.scheduler.runAt(expiresAt, internal.recipientSession.deleteExpiredSession, { sessionId })
    return expiresAt
  },
})

export const revokeRecipientSession = mutation({
  args: { projectId: v.id("projects"), tokenDigest: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { projectId, tokenDigest }) => {
    if (!DIGEST_PATTERN.test(tokenDigest) || !(await getOwnedProject(ctx, projectId))) return false

    const session = await ctx.db.query("recipientSessions")
      .withIndex("by_digest", (q) => q.eq("tokenDigest", tokenDigest))
      .unique()
    if (session?.projectId === projectId && session.revokedAt === undefined) {
      await ctx.db.patch(session._id, { revokedAt: Date.now() })
    }
    return true
  },
})

export const deleteExpiredSession = internalMutation({
  args: { sessionId: v.id("recipientSessions") },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get(sessionId)
    if (session && session.expiresAt <= Date.now()) await ctx.db.delete(sessionId)
    return null
  },
})
