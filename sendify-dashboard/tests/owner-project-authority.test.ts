// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")
const profile = { name: "Fixture owner", email: "owner@example.test", profileImg: "" }

describe("verified dashboard ownership", () => {
  it("sets up one owner per verified subject and limits the account projection", async () => {
    const t = convexTest(schema, modules)
    const alice = t.withIdentity({ subject: "fixture-alice" })
    const bob = t.withIdentity({ subject: "fixture-bob" })

    await expect(t.mutation(api.owner.createOwner, profile)).rejects.toThrow("Not authenticated")
    await expect(t.query(api.owner.checkExisting, {})).resolves.toBeNull()

    const aliceId = await alice.mutation(api.owner.createOwner, profile)
    await expect(alice.mutation(api.owner.createOwner, profile)).resolves.toBe(aliceId)
    await expect(bob.query(api.owner.checkExisting, {})).resolves.toBeNull()

    const bobId = await bob.mutation(api.owner.createOwner, profile)
    expect(bobId).not.toBe(aliceId)
    await expect(alice.query(api.owner.checkExisting, {})).resolves.toEqual({
      _id: aliceId,
      maxProjects: 3,
      totalCredits: 5,
      remainingCredits: 5,
      notificationSent: 0,
    })

    const stored = await t.run((ctx) => ctx.db.get(aliceId))
    expect(stored?.clerkId).toBe("fixture-alice")
  })

  it("returns a single owner and preserves its starting quota across concurrent first requests", async () => {
    const t = convexTest(schema, modules)
    const alice = t.withIdentity({ subject: "fixture-concurrent-alice" })

    const [first, second] = await Promise.all([
      alice.mutation(api.owner.createOwner, profile),
      alice.mutation(api.owner.createOwner, { ...profile, name: "Second request" }),
    ])
    expect(first).toBe(second)

    const owners = await t.run(({ db }) => db.query("owners").collect())
    expect(owners).toHaveLength(1)
    expect(owners[0]).toMatchObject({
      _id: first, clerkId: "fixture-concurrent-alice", maxProjects: 3,
      totalCredits: 5, remainingCredits: 5, notificationSent: 0, totalNotifications: 500,
    })
  })

  it("keeps owner project operations inside the verified owner scope", async () => {
    const t = convexTest(schema, modules)
    const alice = t.withIdentity({ subject: "fixture-alice" })
    const bob = t.withIdentity({ subject: "fixture-bob" })

    await alice.mutation(api.owner.createOwner, profile)
    await bob.mutation(api.owner.createOwner, profile)
    await expect(t.mutation(api.project.createProject, { name: "Anonymous" })).rejects.toThrow("Not authenticated")
    const { projectId } = await alice.mutation(api.project.createProject, { name: "Alice project" })
    const { projectId: bobProject } = await bob.mutation(api.project.createProject, { name: "Bob project" })

    await expect(t.query(api.project.getAllProjects, {})).resolves.toEqual([])
    expect((await alice.query(api.project.getAllProjects, {})).map(({ _id }) => _id)).toEqual([projectId])
    expect((await bob.query(api.project.getAllProjects, {})).map(({ _id }) => _id)).toEqual([bobProject])
    await expect(t.query(api.project.getProjectById, { projectId })).resolves.toBeNull()
    await expect(bob.query(api.project.getProjectById, { projectId })).resolves.toBeNull()
    await expect(alice.query(api.project.getProjectById, { projectId })).resolves.toMatchObject({
      project: { _id: projectId, name: "Alice project" },
    })
    await expect(bob.mutation(api.project.changeProjectName, { id: projectId, name: "Other" })).rejects.toThrow(
      "Project not found",
    )
    await expect(bob.mutation(api.project.deleteProject, { id: projectId })).rejects.toThrow("Project not found")

    await expect(alice.mutation(api.project.changeProjectName, { id: projectId, name: "Renamed" })).resolves.toBeNull()
    await expect(t.run((ctx) => ctx.db.get(projectId))).resolves.toMatchObject({ name: "Renamed" })
    await expect(alice.mutation(api.project.deleteProject, { id: projectId })).resolves.toBeNull()
    await expect(t.run((ctx) => ctx.db.get(projectId))).resolves.toBeNull()
  })
})
