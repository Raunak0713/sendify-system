/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

it("shows accepted sends in the intended inbox and persists one recipient's dismissal", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  const recipient = backend.withIdentity({ subject: "fixture-recipient" })
  const peer = backend.withIdentity({ subject: "fixture-peer" })
  await owner.mutation(api.owner.createOwner, { name: "Fixture", email: "owner@example.test", profileImg: "" })
  const { projectId: alpha } = await owner.mutation(api.project.createProject, { name: "Alpha" })
  const { projectId: beta } = await owner.mutation(api.project.createProject, { name: "Beta" })

  const userIds = ["fixture-recipient", "fixture-peer"]
  const first = await owner.mutation(api.notification.createNotifications, { projectId: alpha, userIds, content: "First" })
  const second = await owner.mutation(api.notification.createNotifications, { projectId: alpha, userIds, content: "Second" })
  const other = await owner.mutation(api.notification.createNotifications, { projectId: beta, userIds, content: "Other project" })

  const alphaHistory = await recipient.query(api.member.getNotifications, { projectId: alpha })
  expect(alphaHistory.map(({ _id }) => _id)).toEqual(expect.arrayContaining([first.notificationId, second.notificationId]))
  expect(alphaHistory).toHaveLength(2)
  await recipient.mutation(api.member.dismissNotification, { projectId: alpha, notificationId: first.notificationId })

  const signedInAgain = backend.withIdentity({ subject: "fixture-recipient" })
  expect(await signedInAgain.query(api.member.getNotifications, { projectId: alpha }))
    .toMatchObject([{ _id: second.notificationId }])
  expect(await signedInAgain.query(api.member.getNotifications, { projectId: beta }))
    .toMatchObject([{ _id: other.notificationId }])
  const peerHistory = await peer.query(api.member.getNotifications, { projectId: alpha })
  expect(peerHistory.map(({ _id }) => _id)).toContain(first.notificationId)
})

it("provisions distinct fresh fixture projects and rejects a missing project before writing", async () => {
  const previousProjectId = await verifyFreshFixture()
  const freshProjectId = await verifyFreshFixture(previousProjectId)
  expect(freshProjectId).not.toBe(previousProjectId)
})

async function verifyFreshFixture(previousProjectId?: string) {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  const recipient = backend.withIdentity({ subject: "fixture-recipient" })
  await owner.mutation(api.owner.createOwner, { name: "Fixture", email: "owner@example.test", profileImg: "" })
  const project = await owner.mutation(api.project.createProject, { name: "Fixture inbox" })
  let projectId = project.projectId

  // The in-memory test allocator can repeat IDs across fresh databases.
  if (projectId === previousProjectId) {
    await owner.mutation(api.project.deleteProject, { id: projectId })
    const replacement = await owner.mutation(api.project.createProject, { name: "Fixture inbox" })
    projectId = replacement.projectId
  }

  const send = (targetProjectId: string) => owner.mutation(api.notification.createNotifications, {
    projectId: targetProjectId,
    userIds: ["fixture-recipient"],
    content: "Fixture message",
  })

  if (previousProjectId) {
    await expect(send(previousProjectId)).rejects.toThrow("FORBIDDEN")
    expect(await backend.run(async ({ db }) => ({
      notifications: await db.query("notifications").collect(),
      members: await db.query("members").collect(),
      links: await db.query("notificationMembers").collect(),
      quotas: await db.query("demoSendQuotas").collect(),
    }))).toEqual({ notifications: [], members: [], links: [], quotas: [] })
  }

  const { notificationId } = await send(projectId)
  const inbox = await recipient.query(api.member.getNotifications, { projectId })
  expect(inbox).toMatchObject([{ _id: notificationId, projectId, content: "Fixture message" }])

  const members = await backend.run(({ db }) => db.query("members").collect())
  expect(members).toMatchObject([{ projectId, developerUserId: "fixture-recipient" }])
  return projectId
}
