// @vitest-environment node
/// <reference types="vite/client" />
import { createHash } from "node:crypto"
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("projects public fields and replaces keys through an owner-only, write-only setup flow", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "key-fixture-owner" })
  const other = t.withIdentity({ subject: "key-fixture-other" })
  const profile = { name: "Key fixture", email: "keys@example.test", profileImg: "" }
  await owner.mutation(api.owner.createOwner, profile)
  await other.mutation(api.owner.createOwner, profile)
  const created = await owner.mutation(api.project.createProject, { name: "Key fixture project" })
  expect(Object.keys(created)).toEqual(["projectId"])
  const { projectId } = created

  const readProject = () => owner.query(api.project.getProjectById, { projectId })
  const issue = (expectedVersion: number) => owner.action(api.project.issueSendKey, { projectId, expectedVersion })
  expect((await readProject())?.sendKey).toEqual({ configured: false, version: 0 })
  await expect(t.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })).rejects.toThrow("UNAUTHORIZED")
  await expect(other.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })).rejects.toThrow("UNAUTHORIZED")

  const legacyKey = "synthetic-legacy-key"
  await t.run((ctx) => ctx.db.patch(projectId, { APIKEY: legacyKey }))
  const legacyProject = await readProject()
  expect(legacyProject?.sendKey).toEqual({ configured: true, version: 0 })
  expect(JSON.stringify(legacyProject)).not.toContain(legacyKey)
  expect(JSON.stringify(await owner.query(api.project.getAllProjects, {}))).not.toContain(legacyKey)

  vi.stubEnv("SOCKET_SERVER_URL", "https://relay.example.test")
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-publisher")
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })))
  const send = (apiKey: string) => t.action(api.notification.sendNotifications, {
    projectId, apiKey, userIds: ["recipient"], content: "Fixture notification",
  })
  expect(await send(legacyKey)).toMatchObject({ projectId, delivery: "published" })
  const migrated = await t.run((ctx) => ctx.db.get(projectId))
  expect(migrated).not.toHaveProperty("APIKEY")
  expect(migrated?.sendKeyHash).toBe(createHash("sha256").update(legacyKey).digest("hex"))

  const issued = await issue(0)
  expect(issued.apiKey).toMatch(/^sendify_[0-9a-f]{64}$/)
  await expect(issue(0)).rejects.toThrow("CREDENTIAL_CHANGED")
  expect(await send(legacyKey)).toEqual({ error: "UNAUTHORIZED" })
  expect(await send(issued.apiKey)).toMatchObject({ projectId, delivery: "published" })
  const stored = await t.run((ctx) => ctx.db.get(projectId))
  expect(stored).not.toHaveProperty("APIKEY")
  expect(stored?.sendKeyHash).toBe(createHash("sha256").update(issued.apiKey).digest("hex"))

  const listed = await owner.query(api.project.getAllProjects, {})
  expect(listed.map(({ _id, name }) => ({ _id, name }))).toEqual([{ _id: projectId, name: "Key fixture project" }])
  expect(Object.keys(listed[0] ?? {}).sort()).toEqual(["_creationTime", "_id", "name"])
  const detailed = await readProject()
  expect(detailed?.project).toEqual(listed[0])
  expect(detailed?.sendKey).toEqual({ configured: true, version: 1 })
  expect(JSON.stringify(detailed)).not.toContain(issued.apiKey)
  expect(JSON.stringify(detailed)).not.toContain(stored?.sendKeyHash)
})
