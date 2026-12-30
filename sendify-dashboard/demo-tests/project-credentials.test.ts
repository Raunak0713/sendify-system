/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api, internal } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

it("projects expose display metadata and stop issuing or storing demo keys", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "demo-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, { name: "Demo", email: "", profileImg: "" })
  const legacyId = await t.run((ctx) => ctx.db.insert("projects", {
    name: "Legacy",
    ownerId,
    APIKEY: "fixture-legacy-key-sentinel",
  }))

  const creation = await owner.mutation(api.project.createProject, { name: "New fixture" })
  expect(creation).toEqual({ projectId: creation.projectId })
  const stored = await t.run((ctx) => ctx.db.get(creation.projectId))
  expect(stored).toMatchObject({ name: "New fixture", ownerId })
  expect(stored).not.toHaveProperty("APIKEY")
  expect(await owner.query(api.project.getAllProjects, {})).toEqual([
    { _id: legacyId, name: "Legacy" },
    { _id: creation.projectId, name: "New fixture" },
  ])
  expect(await owner.query(api.project.getProjectById, { projectId: legacyId })).toEqual({
    project: { _id: legacyId, name: "Legacy" },
    members: [],
  })

  expect(await t.mutation(internal.project.removeRetiredProjectKeys, { cursor: null })).toEqual({ removed: 1, cursor: null })
  const cleaned = await t.run((ctx) => ctx.db.get(legacyId))
  expect(cleaned).toMatchObject({ name: "Legacy", ownerId })
  expect(cleaned).not.toHaveProperty("APIKEY")
  expect(await t.mutation(internal.project.removeRetiredProjectKeys, { cursor: null })).toEqual({ removed: 0, cursor: null })
})

it("cleans legacy keys across pages with a repeatable cursor", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "demo-batch-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, { name: "Demo", email: "", profileImg: "" })
  await t.run(async (ctx) => {
    for (let index = 0; index < 101; index += 1) {
      await ctx.db.insert("projects", {
        name: `Fixture ${index}`,
        ownerId,
        APIKEY: "fixture-legacy-key-sentinel",
      })
    }
  })

  const first = await t.mutation(internal.project.removeRetiredProjectKeys, { cursor: null })
  expect(first.removed).toBe(100)
  expect(first.cursor).not.toBeNull()
  const second = await t.mutation(internal.project.removeRetiredProjectKeys, { cursor: first.cursor })
  expect(second).toEqual({ removed: 1, cursor: null })

  const remaining = await t.run(async (ctx) => {
    const projects = await ctx.db.query("projects").collect()
    return projects.filter((project) => project.APIKEY !== undefined).length
  })
  expect(remaining).toBe(0)
})
