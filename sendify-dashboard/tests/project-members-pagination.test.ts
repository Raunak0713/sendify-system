// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { expect, it, vi } from "vitest"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"
import { getProjectSetupRecipient } from "../lib/project-setup-recipient"

const modules = import.meta.glob("../convex/**/*.ts")

it("keeps owner and service send reads constant as membership grows and pages the roster separately", async () => {
  vi.useFakeTimers()
  try {
    const backend = convexTest(schema, modules)
    const owner = backend.withIdentity({ subject: "project-members-owner" })
    const ownerId = await owner.mutation(api.owner.createOwner, {
      name: "Membership fixture", email: "membership@example.test", profileImg: "",
    })
    const { projectId: small } = await owner.mutation(api.project.createProject, { name: "Small" })
    const { projectId: large } = await owner.mutation(api.project.createProject, { name: "Large" })
    const key = "synthetic-members-send-key"
    const userId = "target"
    for (const projectId of [small, large]) {
      await backend.run(async ({ db }) => {
        await db.patch(projectId, { APIKEY: key })
        await db.insert("members", { projectId, developerUserId: userId })
        await db.insert("members", { projectId, developerUserId: getProjectSetupRecipient(projectId) })
      })
    }
    await backend.run(async ({ db }) => {
      for (let i = 0; i < 1200; i++) {
        await db.insert("members", { projectId: large, developerUserId: `unrelated-${i}` })
      }
    })

    const { Convex } = globalThis as typeof globalThis & {
      Convex: { asyncSyscall: (operation: string, args: string) => Promise<string> }
    }
    const syscalls = vi.spyOn(Convex, "asyncSyscall")
    const readOperations = () => syscalls.mock.calls
      .map(([name]) => name)
      .filter((name) => ["1.0/get", "1.0/queryStreamNext", "1.0/queryPage"].includes(name))
    for (const apiKey of [undefined, key]) {
      const actor = apiKey ? backend : owner
      const reads = []
      for (const projectId of [small, large]) {
        syscalls.mockClear()
        await expect(actor.action(api.notification.sendNotifications, {
          projectId, userIds: [userId], content: "Matched send", apiKey,
        })).resolves.toMatchObject({ projectId, delivery: "queued" })
        reads.push(readOperations())
      }
      expect(reads[0]).toContain("1.0/queryStreamNext")
      expect(reads[1]).toEqual(reads[0])
    }
    syscalls.mockRestore()
    expect((await backend.run(({ db }) => db.get(ownerId)))?.notificationSent).toBe(4)

    const paginationOpts = { cursor: null, numItems: 50 }
    const details = await owner.query(api.project.getProjectById, { projectId: large })
    expect(details).toEqual({
      project: expect.objectContaining({ _id: large, name: "Large" }),
      sendKey: { configured: true, version: 0 },
    })
    const first = await owner.query(api.project.getProjectMembers, { projectId: large, paginationOpts })
    const second = await owner.query(api.project.getProjectMembers, {
      projectId: large, paginationOpts: { ...paginationOpts, cursor: first.continueCursor },
    })
    expect(first.isDone).toBe(false)
    expect(second.isDone).toBe(false)
    expect(first.page).toHaveLength(50)
    expect(second.page).toHaveLength(50)
    expect(new Set([...first.page, ...second.page].map(({ _id }) => _id)).size).toBe(100)
    expect(first.page.map(({ developerUserId }) => developerUserId)).not.toContain(getProjectSetupRecipient(large))
    await expect(backend.query(api.project.getProjectMembers, { projectId: large, paginationOpts }))
      .resolves.toMatchObject({ page: [], isDone: true })
    await expect(backend.query(api.project.getProjectBulkAudience, { projectId: large })).resolves.toEqual([])
    await expect(owner.query(api.project.getProjectBulkAudience, { projectId: small })).resolves.toEqual([userId])
    expect(await owner.query(api.project.getProjectBulkAudience, { projectId: large })).toHaveLength(101)
  } finally {
    vi.useRealTimers()
  }
})
