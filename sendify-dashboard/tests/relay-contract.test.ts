/// <reference types="vite/client" />
// @vitest-environment node

import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import contract from "../../sendify-socket/tests/fixtures/contract.json"
import { api, internal } from "../convex/_generated/api"
import schema from "../convex/schema"
import { readRelayError, relayErrorCode } from "../lib/relay-publication"

const modules = import.meta.glob("../convex/**/*.ts")
const publication = contract.publications["1"]

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function dispatchTo(respond: (notificationId: string) => Response) {
  vi.useFakeTimers()
  vi.spyOn(console, "info").mockImplementation(() => {})
  vi.stubEnv("SOCKET_SERVER_URL", "http://127.0.0.1:1")
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "contract-publisher")
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "contract-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Contract", email: "contract@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Contract" })
  const { notificationId, outboxId } = await backend.run(async ({ db }) => {
    const { content, buttonText, buttonUrl, userIds } = publication
    const notificationId = await db.insert("notifications", { projectId, content, buttonText, buttonUrl })
    const outboxId = await db.insert("notificationOutbox", { projectId, notificationId, userIds, attempts: 0, nextAttemptAt: Date.now() })
    return { notificationId, outboxId }
  })
  const relay = vi.fn<typeof fetch>(async () => respond(notificationId))
  vi.stubGlobal("fetch", relay)
  await backend.action(internal.outbox.dispatch, { outboxId })
  const entry = await backend.run(({ db }) => db.get(outboxId))
  return { body: JSON.parse(String(relay.mock.calls[0]?.[1]?.body)), entry, ids: { projectId, notificationId, outboxId } }
}

it("publishes the current relay format and reads its documented response", async () => {
  const { body, entry, ids } = await dispatchTo((notificationId) => Response.json({ ...contract.accepted, notificationId }))
  expect(body).toEqual({ ...publication, ...ids, timestamp: expect.any(Number) })
  expect(entry).toMatchObject({ publishedAt: expect.any(Number), routing: contract.accepted.routing })
})

it.each(contract.errors)("handles the relay's $status $code response", async ({ status, code, retryable }) => {
  const error = { code, retryable, error: "Synthetic error", requestId: "00000000-0000-4000-8000-000000000001" }
  const { entry } = await dispatchTo(() => Response.json(error, { status }))
  expect(readRelayError(error, status)).toBe(code)
  if (retryable) expect(entry).toMatchObject({ nextAttemptAt: expect.any(Number) })
  else expect(entry).toMatchObject({ failure: { reason: "relay_response", status, code } })
  expect(entry?.failure === undefined).toBe(retryable)
})

it("knows every error code in the contract", () => {
  const known = relayErrorCode.members.map(({ value }) => value)
  expect([...new Set(contract.errors.map(({ code }) => code))].sort()).toEqual([...known].sort())
})
