/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api } from "../convex/_generated/api"
import { PROJECT_STATS_LIMIT } from "../convex/project"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")

async function createProject() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "stats-fixture-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Stats fixture", email: "stats@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Stats fixture" })
  return { backend, projectId, stats: () => owner.query(api.project.getProjectStats, { projectId }) }
}

it("totals accepted recipients, leaves out the setup recipient, and hides another owner's project", async () => {
  const { backend, projectId, stats } = await createProject()
  expect(await stats()).toEqual({ accepted: 0, acceptedIsPartial: false, recipients: 0, recipientsIsPartial: false })

  // The third notification predates recorded counts.
  await backend.run(async ({ db }) => {
    for (const acceptedRecipientCount of [2, 2, undefined]) {
      await db.insert("notifications", { projectId, content: "Stats fixture", acceptedRecipientCount })
    }
    for (const developerUserId of ["first", "second", `sendify-setup-test-${projectId}`]) {
      await db.insert("members", { projectId, developerUserId })
    }
  })
  expect(await stats()).toEqual({
    accepted: 4, acceptedIsPartial: false, recipients: 2, recipientsIsPartial: false, lastSentAt: expect.any(Number),
  })

  await expect(backend.query(api.project.getProjectStats, { projectId })).resolves.toBeNull()
  await expect(backend.withIdentity({ subject: "another-owner" }).query(api.project.getProjectStats, { projectId }))
    .resolves.toBeNull()
})

it("stops counting at the limit and says that the count is partial", async () => {
  const { backend, projectId, stats } = await createProject()
  const addMembers = (from: number, to: number) => backend.run(async ({ db }) => {
    for (let i = from; i < to; i++) await db.insert("members", { projectId, developerUserId: `recipient-${i}` })
  })

  await addMembers(0, PROJECT_STATS_LIMIT)
  expect(await stats()).toMatchObject({ recipients: PROJECT_STATS_LIMIT, recipientsIsPartial: false })
  await addMembers(PROJECT_STATS_LIMIT, PROJECT_STATS_LIMIT + 5)
  expect(await stats()).toMatchObject({ recipients: PROJECT_STATS_LIMIT, recipientsIsPartial: true })
})
