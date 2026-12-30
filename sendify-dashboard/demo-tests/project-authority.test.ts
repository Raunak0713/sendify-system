/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")
const profile = { name: "Synthetic owner", email: "fixture@example.test", profileImg: "" }

describe("demo project ownership", () => {
  it("binds onboarding to the verified owner and isolates project operations", async () => {
    const t = convexTest(schema, modules)
    const alice = t.withIdentity({ subject: "demo-owner-alice" })
    const bob = t.withIdentity({ subject: "demo-owner-bob" })

    await expect(t.mutation(api.owner.createOwner, profile)).rejects.toThrow("UNAUTHENTICATED")
    const aliceId = await alice.mutation(api.owner.createOwner, profile)
    expect(await alice.mutation(api.owner.createOwner, profile)).toBe(aliceId)
    const bobId = await bob.mutation(api.owner.createOwner, profile)
    expect(aliceId).not.toBe(bobId)
    expect(await t.run((ctx) => ctx.db.get(aliceId))).toMatchObject({ clerkId: "demo-owner-alice" })

    await expect(t.mutation(api.project.createProject, { name: "Anonymous project" })).rejects.toThrow("UNAUTHENTICATED")
    const { projectId } = await alice.mutation(api.project.createProject, { name: "Alice's fixture" })
    const { projectId: bobProject } = await bob.mutation(api.project.createProject, { name: "Bob's fixture" })
    const { memberId, linkId, bobLinkId } = await t.run(async (ctx) => {
      const memberId = await ctx.db.insert("members", { projectId, developerUserId: "demo-recipient" })
      const bobMemberId = await ctx.db.insert("members", { projectId: bobProject, developerUserId: "demo-recipient" })
      const notificationId = await ctx.db.insert("notifications", { projectId, content: "Alice's fixture" })
      const bobNotificationId = await ctx.db.insert("notifications", { projectId: bobProject, content: "Bob's fixture" })
      const linkId = await ctx.db.insert("notificationMembers", { memberId, notificationId })
      const bobLinkId = await ctx.db.insert("notificationMembers", { memberId: bobMemberId, notificationId: bobNotificationId })
      return { memberId, linkId, bobLinkId }
    })

    expect(await t.query(api.project.getAllProjects, {})).toEqual([])
    expect(await alice.query(api.project.getAllProjects, {})).toEqual([{ _id: projectId, name: "Alice's fixture" }])
    expect(await bob.query(api.project.getAllProjects, {})).toEqual([{ _id: bobProject, name: "Bob's fixture" }])
    expect(await t.query(api.project.getProjectById, { projectId })).toBeNull()
    expect(await bob.query(api.project.getProjectById, { projectId })).toBeNull()
    expect(await alice.query(api.project.getProjectById, { projectId })).toEqual({
      project: { _id: projectId, name: "Alice's fixture" },
      members: [{ _id: memberId, developerUserId: "demo-recipient" }],
    })

    for (const actor of [t, bob]) {
      const code = actor === t ? "UNAUTHENTICATED" : "FORBIDDEN"
      await expect(actor.mutation(api.project.changeProjectName, { id: projectId, name: "Other" })).rejects.toThrow(code)
      await expect(actor.mutation(api.project.deleteProject, { id: projectId })).rejects.toThrow(code)
      await expect(actor.mutation(api.member.deleteMember, { id: memberId })).rejects.toThrow(code)
    }

    const stored = await t.run(async (ctx) => ({ project: await ctx.db.get(projectId), link: await ctx.db.get(linkId) }))
    expect(stored.project?.name).toBe("Alice's fixture")
    expect(stored.link?.memberId).toBe(memberId)
    await alice.mutation(api.project.changeProjectName, { id: projectId, name: "Renamed" })
    expect(await alice.query(api.project.getAllProjects, {})).toEqual([{ _id: projectId, name: "Renamed" }])
    await alice.mutation(api.member.deleteMember, { id: memberId })
    expect(await t.run((ctx) => ctx.db.get(linkId))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(memberId))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(bobLinkId))).not.toBeNull()
    await alice.mutation(api.project.deleteProject, { id: projectId })
    expect(await alice.query(api.project.getProjectById, { projectId })).toBeNull()
    expect(await bob.query(api.project.getAllProjects, {})).toHaveLength(1)
  })
})
