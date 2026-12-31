// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { getScopedRecipientNotificationPage } from "../convex/recipientScope"
import schema from "../convex/schema"
import { HISTORY_PAGE_SIZE } from "../lib/history-pagination"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const externalId = "history-recipient"
const recipientSessionToken = Buffer.alloc(32, 16).toString("base64url")

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function setup() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "history-owner" })
  await owner.mutation(api.owner.createOwner, {
    name: "History owner", email: "history@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "History" })
  const { projectId: neighbor } = await owner.mutation(api.project.createProject, { name: "Neighbor" })
  const memberId = await backend.run(({ db }) => db.insert("members", { projectId, developerUserId: externalId }))
  await owner.mutation(api.recipientSession.createRecipientSession, {
    projectId,
    developerUserId: externalId,
    tokenDigest: createHash("sha256").update(recipientSessionToken).digest("hex"),
  })
  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [reference, args = {}] = parameters
    return backend.action(reference, args)
  })
  const projectPage = (cursor: string | null = null) => owner.query(api.notification.getNotificationPageByProject, {
    projectId, paginationOpts: { numItems: HISTORY_PAGE_SIZE, cursor },
  })
  const restPage = async (cursor?: string) => {
    const url = new URL("https://history.example.test/api/v1/get-notifications")
    if (cursor !== undefined) url.searchParams.set("cursor", cursor)
    const response = await readHistory(new Request(url, {
      method: "POST", headers: { Authorization: `Bearer ${recipientSessionToken}` },
    }))
    expect(response.status).toBe(200)
    return {
      bytes: Buffer.byteLength(await response.clone().text()),
      ...(await response.json() as { notifications: { _id: string }[]; nextCursor?: string }),
    }
  }
  return { backend, owner, projectId, neighbor, memberId, projectPage, restPage }
}

it("bounds a recipient and project page while continuing past equal timestamps and new inserts", async () => {
  // At this millisecond precision Convex Test's injected 0.001 tie breaker rounds
  // to the same _creationTime, exercising the implicit document-ID tie breaker.
  const now = vi.spyOn(Date, "now").mockReturnValue(100_000_000_000_000)
  const fixture = await setup()
  const { backend, projectId, neighbor, memberId, projectPage, restPage } = fixture
  const seed = (count: number, tenant = projectId) => backend.run(async ({ db }) => {
    const ids: Id<"notifications">[] = []
    for (let i = 0; i < count; i++) {
      const notificationId = await db.insert("notifications", {
        projectId: tenant, content: `History row ${i}`.padEnd(280, "."), acceptedRecipientCount: 1,
      })
      if (tenant === projectId) {
        await db.insert("notificationMembers", { projectId, memberId, notificationId })
      }
      ids.push(notificationId)
    }
    return ids.reverse()
  })
  const firstBatch = await seed(30)
  const measure = () => backend.run(async ({ db }) => {
    const readById = vi.spyOn(db, "get")
    const result = await getScopedRecipientNotificationPage({ db }, projectId, externalId, null, HISTORY_PAGE_SIZE)
    return { payloadReads: readById.mock.calls.length, rows: result.page.length }
  })
  expect(await measure()).toEqual({ payloadReads: HISTORY_PAGE_SIZE, rows: HISTORY_PAGE_SIZE })
  const smallResponse = await restPage()

  const originals = [...await seed(130), ...firstBatch]
  await seed(135, neighbor)
  const firstProjectPage = await projectPage()
  const firstRecipientPage = await restPage()
  expect(await measure()).toEqual({ payloadReads: HISTORY_PAGE_SIZE, rows: HISTORY_PAGE_SIZE })
  expect(firstRecipientPage.bytes).toBeLessThan(12_000)
  expect(Math.abs(firstRecipientPage.bytes - smallResponse.bytes)).toBeLessThan(256)
  expect(firstProjectPage.page.map(({ _id }) => _id)).toEqual(originals.slice(0, HISTORY_PAGE_SIZE))
  expect(firstRecipientPage.notifications.map(({ _id }) => _id)).toEqual(originals.slice(0, HISTORY_PAGE_SIZE))
  expect(new Set(firstProjectPage.page.map(({ _creationTime }) => _creationTime)).size).toBe(1)
  expect(firstRecipientPage.notifications[0]).not.toHaveProperty("acceptedRecipientCount")

  now.mockReturnValue(Date.now() + 1)
  const [latest] = await seed(1)
  expect((await projectPage()).page[0]?._id).toBe(latest)
  expect((await restPage()).notifications[0]?._id).toBe(latest)

  const projectIds = firstProjectPage.page.map(({ _id }) => _id)
  let projectResult = firstProjectPage
  while (!projectResult.isDone) {
    projectResult = await projectPage(projectResult.continueCursor)
    projectIds.push(...projectResult.page.map(({ _id }) => _id))
  }
  expect(projectIds).toEqual(originals)

  const recipientIds = firstRecipientPage.notifications.map(({ _id }) => _id)
  let recipientResult = firstRecipientPage
  while (recipientResult.nextCursor) {
    recipientResult = await restPage(recipientResult.nextCursor)
    recipientIds.push(...recipientResult.notifications.map(({ _id }) => _id))
  }
  expect(recipientIds).toEqual(originals)

  await backend.mutation(api.notification.deleteNotificationForMember, {
    recipientSessionToken, notificationId: latest!,
  })
  expect((await projectPage()).page[0]).toMatchObject({ _id: latest, acceptedRecipientCount: 1 })
  expect((await restPage()).notifications.some(({ _id }) => _id === latest)).toBe(false)
})

it("continues across sparse pages and deduplicates previously stored recipient associations", async () => {
  const { backend, owner, projectId, memberId, restPage } = await setup()
  const original = await backend.run(async ({ db }) => {
    const duplicate = await db.insert("members", { projectId, developerUserId: externalId })
    const notificationId = await db.insert("notifications", { projectId, content: "Legacy notification" })
    await db.insert("notificationMembers", { memberId, notificationId })
    await db.insert("notificationMembers", { memberId: duplicate, notificationId })
    for (let i = 0; i < HISTORY_PAGE_SIZE; i++) {
      await db.insert("notifications", { projectId, content: "Unrelated history" })
    }
    return notificationId
  })

  const first = await restPage()
  expect(first.notifications).toEqual([])
  expect(first.nextCursor).toBeDefined()
  const second = await restPage(first.nextCursor)
  expect(second.notifications.map(({ _id }) => _id)).toEqual([original])
  expect(second.nextCursor).toBeUndefined()
  expect(await owner.query(api.notification.getPlaygroundNotifications, {
    projectId, developerUserId: externalId, acceptedId: original,
  })).toEqual([{ _id: original, content: "Legacy notification" }])
})

it("finds a project reference directly and paginates only the selected dates", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 0, 1))
  const { backend, owner, projectId, neighbor } = await setup()
  const seed = (tenant: Id<"projects">, count: number) => backend.run(async ({ db }) => {
    const rows = []
    for (let i = 0; i < count; i++) {
      rows.push(await db.insert("notifications", { projectId: tenant, content: "Triage history", acceptedRecipientCount: 1 }))
    }
    return rows.reverse()
  })
  const [reference] = await seed(projectId, 80)
  const [otherReference] = await seed(neighbor, 1)

  const from = Date.UTC(2026, 0, 2)
  now.mockReturnValue(from)
  const dateRows = await seed(projectId, HISTORY_PAGE_SIZE + 6)
  const before = Date.UTC(2026, 0, 3)
  now.mockReturnValue(before)
  await seed(projectId, 85)

  const page = (cursor: string | null = null) =>
    owner.query(api.notification.getNotificationPageByProject, {
      projectId, from, before, paginationOpts: { cursor, numItems: 500 },
    })
  const first = await page()
  expect(first.page.map(({ _id }) => _id)).toEqual(dateRows.slice(0, HISTORY_PAGE_SIZE))
  expect(first.isDone).toBe(false)
  const last = await page(first.continueCursor)
  expect(last.page.map(({ _id }) => _id)).toEqual(dateRows.slice(HISTORY_PAGE_SIZE))
  expect(last.isDone).toBe(true)

  const lookup = (id: string, dates = {}) =>
    owner.query(api.notification.getNotificationByProjectReference, { projectId, reference: id, ...dates })
  expect(await lookup(reference!)).toMatchObject({ _id: reference, acceptedRecipientCount: 1 })
  expect(await lookup(reference!, { from, before })).toBeNull()
  expect(await lookup(dateRows[0]!, { from, before })).toMatchObject({ _id: dateRows[0] })
  expect(await lookup(otherReference!)).toBeNull()
  expect(await lookup("invalid-reference")).toBeNull()
  expect(await backend.withIdentity({ subject: "neighbor" }).query(api.notification.getNotificationByProjectReference, {
    projectId, reference: reference!,
  })).toBeNull()
})
