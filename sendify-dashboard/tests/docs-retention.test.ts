// @vitest-environment node
/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import { NOTIFICATION_PAYLOAD_RETENTION_HOURS } from "../convex/retention"
import schema from "../convex/schema"
import { INACTIVE_USER_CLEANUP_HOURS } from "../lib/constants"

// Each claim in the "Stored data and retention" guide has a check here or in the
// tests listed in convex/README.md.
const guide = readFileSync(resolve(__dirname, "../../sendify-docs/data.mdx"), "utf8")
const modules = import.meta.glob("../convex/**/*.ts")
const recipient = "docs-retention-recipient"
const token = Buffer.alloc(32, 7).toString("base64url")
const hourMs = 60 * 60 * 1_000

function documented(row: RegExp) {
  const value = Number(row.exec(guide)?.[1])
  expect(value, `data.mdx no longer states ${row}`).toBeGreaterThan(0)
  return value
}

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-06-01T12:00:00Z") }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function setup() {
  // Without a relay, live delivery ends at once. Acceptance doesn't depend on it.
  vi.stubEnv("SOCKET_SERVER_URL", "")
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "docs-retention-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Retention guide", email: "guide@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Retention guide" })
  const send = async () => {
    const accepted = await owner.action(api.notification.sendNotifications, {
      projectId, userIds: [recipient, "docs-retention-peer"], content: "Retention guide text", idempotencyKey: "guide",
    })
    if ("error" in accepted) throw new Error(accepted.error)
    return accepted.notificationId
  }
  const openSession = () => owner.mutation(api.recipientSession.createRecipientSession, {
    projectId, developerUserId: recipient, tokenDigest: createHash("sha256").update(token).digest("hex"),
  })
  const rows = () => backend.run(async ({ db }) => ({
    notifications: await db.query("notifications").collect(),
    links: await db.query("notificationMembers").collect(),
    members: await db.query("members").collect(),
    sessions: await db.query("recipientSessions").collect(),
    dispatches: await db.query("notificationOutbox").collect(),
    audits: await db.query("notificationDismissalAudits").collect(),
    budgets: await db.query("requestBudgets").collect(),
    debits: await db.query("notificationDebits").collect(),
  }))
  return { backend, owner, projectId, send, openSession, rows }
}

it("publishes the periods that the code applies", async () => {
  expect(documented(/^\| Notification text, button text, and link \| (\d+) days after/m) * 24).toBe(NOTIFICATION_PAYLOAD_RETENTION_HOURS)
  expect(documented(/until the (\d+) days end/) * 24).toBe(NOTIFICATION_PAYLOAD_RETENTION_HOURS)
  expect(documented(/^\| Recipient ID \| (\d+) days after/m) * 24).toBe(INACTIVE_USER_CLEANUP_HOURS)

  const { openSession, rows, backend } = await setup()
  const expiresAt = await openSession()
  const sessionMs = documented(/^\| Recipient session \| (\d+) hour/m) * hourMs
  expect(expiresAt).toBe(Date.now() + sessionMs)
  expect(JSON.stringify((await rows()).sessions)).not.toContain(token)
  await vi.advanceTimersByTimeAsync(sessionMs)
  await backend.finishInProgressScheduledFunctions()
  expect((await rows()).sessions).toEqual([])
})

it("drops queued recipient IDs, and keeps the text after a dismissal", async () => {
  const { backend, send, openSession, rows } = await setup()
  const notificationId = await send()
  expect((await rows()).dispatches[0]?.userIds).toContain(recipient)
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  const [dispatch] = (await rows()).dispatches
  expect(dispatch?.userIds).toBeUndefined()
  expect(dispatch?.idempotencyKey).toBe("guide")

  await openSession()
  await backend.mutation(api.notification.deleteNotificationForMember, { notificationId, recipientSessionToken: token })
  const { notifications, links } = await rows()
  expect(notifications).toEqual([expect.objectContaining({ content: "Retention guide text" })])
  expect(links).toHaveLength(1)
})

it("removes a recipient without removing the text", async () => {
  const { backend, owner, send, rows } = await setup()
  await send()
  const member = (await rows()).members.find(({ developerUserId }) => developerUserId === recipient)
  await owner.mutation(api.member.deleteMember, { id: member!._id })
  await backend.finishAllScheduledFunctions(vi.runAllTimers)
  const { members, links, notifications } = await rows()
  expect(members.map(({ developerUserId }) => developerUserId)).toEqual(["docs-retention-peer"])
  expect(links).toHaveLength(1)
  expect(notifications).toHaveLength(1)
})

it("deletes a project's data and keeps only usage counts", async () => {
  const { backend, owner, projectId, send, openSession, rows } = await setup()
  await send()
  await openSession()
  await owner.mutation(api.project.deleteProject, { id: projectId })
  await expect(backend.query(internal.notification.getRelayRecipientScope, { recipientSessionToken: token, now: Date.now() }))
    .resolves.toBeNull()
  await backend.finishAllScheduledFunctions(vi.runAllTimers)

  const { debits, ...deleted } = await rows()
  for (const [table, remaining] of Object.entries(deleted)) expect(remaining, table).toEqual([])
  expect(debits).toEqual([expect.objectContaining({ notifications: 2 })])
  expect(JSON.stringify(debits)).not.toContain(recipient)
})
