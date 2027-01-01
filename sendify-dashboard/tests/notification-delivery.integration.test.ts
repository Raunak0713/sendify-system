// @vitest-environment node
/// <reference types="vite/client" />

import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { io as connect } from "socket.io-client"
import { afterEach, expect, it, vi } from "vitest"
import { createRelay } from "../../sendify-socket/src/relay"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { POST as send } from "../app/api/v1/send-notifications/route"
import { api, internal } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const serviceKey = "fixture-delivery-send-key"
const publisherToken = "fixture-delivery-publisher-token"
const recipient = "durable-delivery-recipient"
const recipientToken = Buffer.alloc(32, 22).toString("base64url")
const relayUrl = "https://relay.delivery.example.test"
const originalContent = "Durable notification"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

async function setup() {
  vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00Z") })
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", publisherToken)

  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "delivery-fixture-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Delivery fixture", email: "delivery@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Durable fixture" })
  await backend.run(async ({ db }) => {
    await db.patch(projectId, { APIKEY: serviceKey })
    // The next debit crosses a credit boundary, making both quota changes observable.
    await db.patch(ownerId, { notificationSent: 99 })
  })
  await owner.mutation(api.recipientSession.createRecipientSession, {
    projectId,
    developerUserId: recipient,
    tokenDigest: createHash("sha256").update(recipientToken).digest("hex"),
  })

  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [reference, args = {}] = parameters
    return backend.action(reference, args)
  })

  const relay = vi.fn<typeof fetch>()
  vi.stubGlobal("fetch", relay)

  function request(
    key: string,
    content = originalContent,
    userIds = [recipient],
    action?: { buttonText: string; buttonUrl: string },
  ) {
    return send(new NextRequest("https://delivery.example.test/api/v1/send-notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        "X-API-Key": serviceKey,
        "X-Project-ID": projectId,
      },
      body: JSON.stringify({ projectId, userIds, content, ...action }),
    }))
  }

  async function historyIds() {
    const response = await readHistory(new Request("https://delivery.example.test/api/v1/get-notifications", {
      method: "POST",
      headers: { Authorization: `Bearer ${recipientToken}` },
    }))
    expect(response.status).toBe(200)
    const result = await response.json()
    return result.notifications.map((row: { _id: string }) => row._id)
  }

  function bringRelayOnline() {
    relay.mockImplementation(async () => new Response(null, { status: 204 }))
  }

  function outboxState() {
    return backend.run(async ({ db }) => ({
      notifications: await db.query("notifications").collect(),
      links: await db.query("notificationMembers").collect(),
      dispatches: await db.query("notificationOutbox").collect(),
      quota: await db.get(ownerId),
    }))
  }

  return { backend, owner, relay, projectId, request, historyIds, bringRelayOnline, outboxState }
}

it("commits acceptance before live dispatch and publishes the same stored ID", async () => {
  const { backend, relay, projectId, request, historyIds, bringRelayOnline, outboxState } = await setup()
  bringRelayOnline()

  const response = await request("online-fixture")
  expect(response.status).toBe(200)
  const accepted = await response.json()
  expect(accepted).toMatchObject({ success: true, projectId, delivery: "queued" })
  expect(relay).not.toHaveBeenCalled()
  expect(await historyIds()).toEqual([accepted.notificationId])

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).toHaveBeenCalledTimes(1)
  const call = relay.mock.calls[0]
  assert(call)
  const [url, init] = call
  expect(String(url)).toBe(`${relayUrl}/send-notification`)
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${publisherToken}`)
  expect(JSON.parse(init?.body as string)).toMatchObject({
    notificationId: accepted.notificationId, projectId, content: originalContent, userIds: [recipient],
  })
  const state = await outboxState()
  expect(state.notifications).toEqual([expect.objectContaining({ _id: accepted.notificationId, projectId })])
  expect(state.links).toEqual([expect.objectContaining({ notificationId: accepted.notificationId, projectId })])
  expect(state.dispatches).toEqual([
    expect.objectContaining({ notificationId: accepted.notificationId, attempts: 1, publishedAt: expect.any(Number) }),
  ])
  expect(state.dispatches[0]?.nextAttemptAt).toBeUndefined()
  expect(state.quota).toMatchObject({ notificationSent: 100, remainingCredits: 4 })
})

it.each([undefined, "http://remote.example.test"])("records unavailable relay configuration %s without network work", async (relayOrigin) => {
  const { backend, relay, request, outboxState } = await setup()
  vi.stubEnv("SOCKET_SERVER_URL", relayOrigin)
  expect((await request("missing-relay-fixture")).status).toBe(200)
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).not.toHaveBeenCalled()
  expect((await outboxState()).dispatches[0]).toMatchObject({
    attempts: 1, failure: { reason: "relay_not_configured" },
  })
})

it("keeps a lost acceptance durable through a relay outage and resumes without another debit", async () => {
  const { backend, relay, projectId, request, historyIds, bringRelayOnline, outboxState } = await setup()
  const logs = vi.spyOn(console, "info").mockImplementation(() => {})
  const relayError = "synthetic upstream error that must not enter logs"
  let timedOutSignal: AbortSignal | null | undefined
  const relayStarted = new Promise<void>((started) => {
    relay.mockImplementationOnce(async (_url, init) => {
      const signal = init?.signal
      timedOutSignal = signal
      started()
      if (!signal) throw new Error("Relay request needs a deadline")
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error(relayError)), { once: true })
      })
    })
  })

  const lost = await request("lost-response-fixture")
  expect(lost.status).toBe(200)
  const requestId = lost.headers.get("X-Request-Id")
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/)
  expect(lost.headers.get("X-Acceptance-Request-Id")).toBe(requestId)
  await lost.body?.cancel()
  expect(relay).not.toHaveBeenCalled()
  const [storedId] = await historyIds()
  expect(storedId).toEqual(expect.any(String))

  await vi.advanceTimersByTimeAsync(1)
  await relayStarted
  expect(timedOutSignal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(5_000)
  await backend.finishInProgressScheduledFunctions()
  expect(timedOutSignal?.aborted).toBe(true)
  expect(relay).toHaveBeenCalledTimes(1)
  expect(await historyIds()).toEqual([storedId])

  const repeated = await Promise.all([request("lost-response-fixture"), request("lost-response-fixture")])
  for (const response of repeated) {
    expect(response.status).toBe(200)
    expect(response.headers.get("X-Request-Id")).not.toBe(requestId)
    expect(response.headers.get("X-Acceptance-Request-Id")).toBe(requestId)
    expect(await response.json()).toMatchObject({ success: true, projectId, notificationId: storedId, delivery: "queued" })
  }
  expect((await request("lost-response-fixture", "Different notification")).status).toBe(409)

  const duringOutage = await outboxState()
  expect(duringOutage.notifications.map(({ _id }) => _id)).toEqual([storedId])
  expect(duringOutage.links).toHaveLength(1)
  expect(duringOutage.dispatches).toEqual([
    expect.objectContaining({ notificationId: storedId, attempts: 1, nextAttemptAt: expect.any(Number) }),
  ])
  expect(duringOutage.dispatches[0]?.publishedAt).toBeUndefined()
  expect(duringOutage.quota).toMatchObject({ notificationSent: 100, remainingCredits: 4 })

  // Convex executes the persisted retry as a fresh scheduled worker invocation.
  bringRelayOnline()
  const retryAt = duringOutage.dispatches[0]?.nextAttemptAt
  if (retryAt === undefined) throw new Error("The relay timeout did not schedule a retry")
  await vi.advanceTimersByTimeAsync(retryAt - Date.now() + 1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).toHaveBeenCalledTimes(2)
  for (const [, init] of relay.mock.calls) {
    expect(new Headers(init?.headers).get("X-Request-Id")).toBe(requestId)
    expect(JSON.parse(init?.body as string)).toMatchObject({
      notificationId: storedId, projectId, content: originalContent, userIds: [recipient],
    })
  }

  const afterRecovery = await outboxState()
  expect(afterRecovery.notifications).toEqual(duringOutage.notifications)
  expect(afterRecovery.links).toEqual(duringOutage.links)
  expect(afterRecovery.quota).toEqual(duringOutage.quota)
  expect(afterRecovery.dispatches).toEqual([
    expect.objectContaining({ notificationId: storedId, attempts: 2, publishedAt: expect.any(Number) }),
  ])
  expect(afterRecovery.dispatches[0]?.nextAttemptAt).toBeUndefined()
  expect(await historyIds()).toEqual([storedId])

  const assertMetric = (name: string, outcome: string, fields: Record<string, unknown>) => {
    expect(logs).toHaveBeenCalledWith("[INFO]", expect.objectContaining({
      ...fields,
      metric: { name, dimensions: { outcome }, durationMs: expect.any(Number) },
    }))
  }
  assertMetric("notification_accept_latency", "success", { requestId, status: 200 })
  assertMetric("notification_accept_latency", "client_error", { status: 409 })
  assertMetric("notification_queue_lag", "claimed", { requestId, attempt: 1 })
  assertMetric("notification_dispatch_latency", "relay_timeout", { requestId, attempt: 1 })
  assertMetric("notification_dispatch_latency", "published", { requestId, attempt: 2 })
  assertMetric("notification_history_recovery", "success", { status: 200 })
  expect(logs).toHaveBeenCalledWith("[INFO]", expect.objectContaining({
    requestId,
    metric: { name: "notification_dispatch_latency", dimensions: { outcome: "relay_timeout" }, durationMs: 5_000 },
  }))
  const serializedLogs = JSON.stringify(logs.mock.calls)
  for (const value of [serviceKey, publisherToken, recipientToken, recipient, originalContent, storedId, projectId, relayError]) {
    expect(serializedLogs).not.toContain(value)
  }
})

it.each([302, 403])("records a permanent HTTP %s rejection without another debit or relay attempt", async (status) => {
  const { backend, owner, projectId, relay, request, historyIds, outboxState } = await setup()
  const requestId = "00000000-0000-4000-8000-000000000000"
  relay.mockResolvedValue(status === 403
    ? Response.json({ code: "PUBLICATION_FORBIDDEN", requestId, retryable: false }, { status })
    : new Response(null, { status, headers: { Location: "https://redirect.example.test" } }))

  const response = await request("permanent-relay-failure")
  const { notificationId } = await response.json()
  expect(response.status).toBe(200)

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).toHaveBeenCalledTimes(1)
  expect(relay.mock.calls[0]?.[1]?.redirect).toBe("manual")

  const state = await outboxState()
  const [entry] = state.dispatches
  assert(entry)
  expect(entry).toMatchObject({
    notificationId, attempts: 1, failure: { at: expect.any(Number), reason: "relay_response", status },
  })
  expect(entry.nextAttemptAt).toBeUndefined()
  expect(entry.claimExpiresAt).toBeUndefined()
  expect(entry.userIds).toBeUndefined()
  expect(entry.publishedAt).toBeUndefined()

  const repeated = await request("permanent-relay-failure")
  expect(await repeated.json()).toMatchObject({ notificationId })
  await vi.advanceTimersByTimeAsync(60_000)
  await backend.mutation(internal.outbox.recoverPending, {})
  await backend.action(internal.outbox.dispatch, { outboxId: entry._id })
  expect(await outboxState()).toEqual(state)
  expect(relay).toHaveBeenCalledTimes(1)
  expect(await historyIds()).toEqual([notificationId])
  await expect(owner.query(api.notification.getNotificationByProjectReference, { projectId, reference: notificationId }))
    .resolves.toMatchObject({
      acceptedRecipientCount: 1,
      liveDispatch: { status: "unavailable", ...(status === 403 ? { code: "PUBLICATION_FORBIDDEN" } : {}) },
    })
})

it("waits for the relay's retry time after an overload response", async () => {
  const { backend, relay, request, outboxState } = await setup()
  relay.mockResolvedValueOnce(Response.json({
    code: "RELAY_OVERLOADED", retryable: true, requestId: "00000000-0000-4000-8000-000000000000",
  }, { status: 429, headers: { "Retry-After": "10" } }))
  relay.mockResolvedValue(new Response(null, { status: 200 }))
  const acceptedAt = Date.now()
  expect((await request("relay-backpressure")).status).toBe(200)

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  const [pending] = (await outboxState()).dispatches
  const retryAt = pending?.nextAttemptAt
  assert(retryAt !== undefined)
  expect(retryAt).toBeGreaterThanOrEqual(acceptedAt + 10_000)
  expect(retryAt).toBeLessThan(acceptedAt + 11_000)
  await vi.advanceTimersByTimeAsync(retryAt - Date.now() - 1)
  expect(relay).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).toHaveBeenCalledTimes(2)
  const [completed] = (await outboxState()).dispatches
  expect(completed).toMatchObject({ attempts: 2, publishedAt: expect.any(Number) })
})

it("retries transient relay responses with jitter and stops at five attempts", async () => {
  const { backend, relay, request, outboxState } = await setup()
  relay.mockResolvedValueOnce(new Response(null, { status: 408 }))
  relay.mockResolvedValueOnce(new Response(null, { status: 429 }))
  relay.mockResolvedValue(new Response(null, { status: 503 }))

  const response = await request("retry-budget")
  const { notificationId } = await response.json()
  expect(response.status).toBe(200)

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  for (let attempt = 1; attempt < 5; attempt++) {
    const [entry] = (await outboxState()).dispatches
    assert(entry?.nextAttemptAt !== undefined)
    const wait = entry.nextAttemptAt - Date.now()
    const backoff = 1_000 * 2 ** (attempt - 1)
    expect(wait).toBeGreaterThanOrEqual(backoff)
    expect(wait).toBeLessThan(2 * backoff)
    expect(entry.attempts).toBe(attempt)

    await vi.advanceTimersByTimeAsync(wait)
    await backend.finishInProgressScheduledFunctions()
  }

  expect(relay).toHaveBeenCalledTimes(5)
  const state = await outboxState()
  const [entry] = state.dispatches
  assert(entry)
  expect(entry).toMatchObject({
    notificationId, attempts: 5, failure: { at: expect.any(Number), reason: "relay_response", status: 503 },
  })
  expect(entry.nextAttemptAt).toBeUndefined()
  expect(entry.claimExpiresAt).toBeUndefined()
  expect(entry.userIds).toBeUndefined()

  await vi.advanceTimersByTimeAsync(60_000)
  await backend.mutation(internal.outbox.recoverPending, {})
  await backend.action(internal.outbox.dispatch, { outboxId: entry._id })
  expect(relay).toHaveBeenCalledTimes(5)
  expect(await outboxState()).toEqual(state)
  expect(state.quota?.notificationSent).toBe(100)
})

it("records an exhausted lease without giving an abandoned worker another dispatch", async () => {
  const { backend, relay, request, outboxState } = await setup()
  await request("expired-final-attempt")
  const [entry] = (await outboxState()).dispatches
  assert(entry)

  await backend.run(({ db }) => db.patch(entry._id, { attempts: 4 }))
  await expect(backend.mutation(internal.outbox.claim, { outboxId: entry._id })).resolves.toMatchObject({ attempt: 5 })
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  const [lastClaim] = (await outboxState()).dispatches
  assert(lastClaim?.claimExpiresAt !== undefined)
  vi.setSystemTime(lastClaim.claimExpiresAt)

  await backend.mutation(internal.outbox.complete, { outboxId: entry._id, attempt: 5, published: true })
  await backend.action(internal.outbox.dispatch, { outboxId: entry._id })
  expect(relay).not.toHaveBeenCalled()
  const [failed] = (await outboxState()).dispatches
  expect(failed).toMatchObject({ attempts: 5, failure: { at: Date.now(), reason: "lease_expired" } })
  expect(failed?.nextAttemptAt).toBeUndefined()
  expect(failed?.publishedAt).toBeUndefined()
})

it("recovers an abandoned worker claim after the lease expires", async () => {
  const { backend, relay, request, bringRelayOnline, outboxState, historyIds } = await setup()
  bringRelayOnline()

  const response = await request("abandoned-worker-fixture")
  expect(response.status).toBe(200)
  const { notificationId } = await response.json()
  const [entry] = (await outboxState()).dispatches
  assert(entry)

  // Take the worker's first claim without running its completion, as if it stopped.
  await expect(backend.mutation(internal.outbox.claim, { outboxId: entry._id })).resolves.toMatchObject({
    attempt: 1, payload: { notificationId },
  })
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).not.toHaveBeenCalled()

  const [abandoned] = (await outboxState()).dispatches
  const reclaimAt = abandoned?.nextAttemptAt
  if (reclaimAt === undefined) throw new Error("The abandoned claim did not retain a recovery time")
  expect(reclaimAt).toBeGreaterThan(Date.now())
  vi.setSystemTime(reclaimAt)
  await backend.mutation(internal.outbox.recoverPending, {})
  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()

  expect(relay).toHaveBeenCalledTimes(1)
  expect(JSON.parse(relay.mock.calls[0]?.[1]?.body as string)).toMatchObject({ notificationId })
  expect(await historyIds()).toEqual([notificationId])
  const recovered = await outboxState()
  expect(recovered.notifications.map(({ _id }) => _id)).toEqual([notificationId])
  expect(recovered.links).toHaveLength(1)
  expect(recovered.dispatches).toEqual([
    expect.objectContaining({ notificationId, attempts: 2, publishedAt: expect.any(Number) }),
  ])
  expect(recovered.dispatches[0]?.nextAttemptAt).toBeUndefined()
  expect(recovered.quota).toMatchObject({ notificationSent: 100, remainingCredits: 4 })
})

it("publishes the original accepted notification after the real relay restarts", async () => {
  const logs = vi.spyOn(console, "info").mockImplementation(() => {})
  const realFetch = globalThis.fetch
  const { backend, owner, relay, request, projectId, historyIds, outboxState } = await setup()
  relay.mockImplementation(realFetch)

  function startRelay(port: number) {
    const instance = createRelay({
      publisherToken,
      authorizePublication: (publication) =>
        backend.action(api.outbox.authorizePublication, { publisherToken, publication }),
      resolveRecipient: (recipientSessionToken) =>
        backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
    })
    instance.server.listen(port, "127.0.0.1")
    return instance
  }

  const originalRelay = startRelay(0)
  await once(originalRelay.server, "listening")
  const { port } = originalRelay.server.address() as AddressInfo
  const address = `http://127.0.0.1:${port}`
  vi.stubEnv("SOCKET_SERVER_URL", address)
  await originalRelay.io.close()

  const intent = "relay-restart-fixture"
  const action = { buttonText: "Open fixture details", buttonUrl: "https://fixture.example.test/details" }
  const response = await request(intent, originalContent, [recipient], action)
  expect(response.status).toBe(200)
  const requestId = response.headers.get("X-Acceptance-Request-Id")
  assert(requestId)
  const lookup = () => backend.query(internal.outbox.lookupDispatchReference, { reference: requestId })
  await expect(lookup()).resolves.toEqual({
    reference: requestId, acceptedAt: expect.any(Number), attempts: 0, outcome: "queued",
  })
  const accepted = await response.json()
  expect(accepted).toMatchObject({ success: true, projectId, delivery: "queued" })
  expect(await historyIds()).toEqual([accepted.notificationId])
  await expect(owner.query(api.notification.getNotificationByProjectReference, {
    projectId, reference: accepted.notificationId,
  })).resolves.toMatchObject({ supportReference: requestId })
  await expect(backend.query(api.notification.getNotificationByProjectReference, {
    projectId, reference: accepted.notificationId,
  })).resolves.toBeNull()

  await vi.advanceTimersByTimeAsync(1)
  await backend.finishInProgressScheduledFunctions()
  expect(relay).toHaveBeenCalledTimes(1)
  await expect(relay.mock.results[0]?.value).rejects.toThrow()
  const duringOutage = await outboxState()
  const [pending] = duringOutage.dispatches
  expect(pending).toMatchObject({ notificationId: accepted.notificationId, attempts: 1 })
  expect(pending?.publishedAt).toBeUndefined()
  assert(pending?.nextAttemptAt)
  expect(duringOutage.notifications.map(({ _id }) => _id)).toEqual([accepted.notificationId])
  expect(duringOutage.links).toHaveLength(1)
  expect(duringOutage.quota).toMatchObject({ notificationSent: 100, remainingCredits: 4 })
  expect(await historyIds()).toEqual([accepted.notificationId])

  const restartedRelay = startRelay(port)
  const socket = connect(address, {
    autoConnect: false, reconnection: false, transports: ["websocket"],
    auth: { recipientSession: recipientToken },
  })
  try {
    await once(restartedRelay.server, "listening")
    const connected = new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve)
      socket.once("connect_error", reject)
    })
    const delivery = new Promise<unknown>((resolve) => socket.once("new-notification", resolve))
    socket.connect()
    await connected

    const repeated = await request(intent, originalContent, [recipient], action)
    expect(repeated.status).toBe(200)
    expect(await repeated.json()).toMatchObject({ notificationId: accepted.notificationId, delivery: "queued" })
    await vi.advanceTimersByTimeAsync(pending.nextAttemptAt - Date.now() + 1)
    await backend.finishInProgressScheduledFunctions()
    await expect(delivery).resolves.toEqual({
      schemaVersion: 1,
      notificationId: accepted.notificationId,
      content: originalContent,
      timestamp: duringOutage.notifications[0]?._creationTime,
      ...action,
    })
    expect(relay).toHaveBeenCalledTimes(2)

    const recovered = await outboxState()
    expect(recovered.notifications).toEqual(duringOutage.notifications)
    expect(recovered.links).toEqual(duringOutage.links)
    expect(recovered.quota).toEqual(duringOutage.quota)
    expect(recovered.dispatches).toEqual([
      expect.objectContaining({ _id: pending._id, notificationId: accepted.notificationId, attempts: 2, publishedAt: expect.any(Number) }),
    ])
    expect(recovered.dispatches[0]?.nextAttemptAt).toBeUndefined()
    expect(await historyIds()).toEqual([accepted.notificationId])
    await expect(lookup()).resolves.toEqual({
      reference: requestId,
      acceptedAt: pending._creationTime,
      attempts: 2,
      outcome: "processed",
      routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
    })
    await expect(backend.query(internal.outbox.lookupDispatchReference, { reference: accepted.notificationId }))
      .resolves.toBeNull()
    const diagnosticLogs = JSON.stringify(logs.mock.calls)
    assert(socket.id)
    assert(pending._id)
    for (const value of [
      recipient, projectId, accepted.notificationId, pending._id, socket.id, originalContent,
      recipientToken, publisherToken, serviceKey, action.buttonText, action.buttonUrl,
    ]) {
      expect(diagnosticLogs).not.toContain(value)
    }
    expect(logs).toHaveBeenCalledWith({
      operation: "notification-relay-publication", serviceVersion: "unversioned", requestId, status: 200,
      outcome: "processed", durationMs: expect.any(Number),
      routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
    })
  } finally {
    socket.disconnect()
    await restartedRelay.io.close()
  }
}, 15_000)

it("reports online, offline, and mixed routing separately from durable acceptance", async () => {
  const realFetch = globalThis.fetch
  const { backend, owner, relay, projectId, request, outboxState } = await setup()
  relay.mockImplementation(realFetch)
  const instance = createRelay({
    publisherToken,
    authorizePublication: (publication) =>
      backend.action(api.outbox.authorizePublication, { publisherToken, publication }),
    resolveRecipient: (recipientSessionToken) =>
      backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
  })
  const sockets: ReturnType<typeof connect>[] = []
  try {
    instance.server.listen(0, "127.0.0.1")
    await once(instance.server, "listening")
    const relayOrigin = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
    vi.stubEnv("SOCKET_SERVER_URL", relayOrigin)
    for (let i = 0; i < 2; i++) {
      const socket = connect(relayOrigin, {
        autoConnect: false, reconnection: false, transports: ["websocket"],
        auth: { recipientSession: recipientToken },
      })
      sockets.push(socket)
      const connected = new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve)
        socket.once("connect_error", reject)
      })
      socket.connect()
      await connected
    }

    const offline = "offline-fixture"
    const fixtures = [
      { label: "Online", userIds: [recipient], offeredRecipientCount: 1, offlineRecipientCount: 0 },
      { label: "Offline", userIds: [offline], offeredRecipientCount: 0, offlineRecipientCount: 1 },
      { label: "Mixed", userIds: [recipient, offline], offeredRecipientCount: 1, offlineRecipientCount: 1 },
    ]
    for (const { label, userIds, offeredRecipientCount, offlineRecipientCount } of fixtures) {
      const response = await request(`routing-${label}`, label, userIds)
      expect(response.status).toBe(200)
      const receipt = await response.json()
      expect(receipt).toMatchObject({ success: true, delivery: "queued" })
      expect(receipt).not.toHaveProperty("routing")
      const reference = receipt.notificationId
      const readStatus = () => owner.query(api.notification.getNotificationByProjectReference, { projectId, reference })
      await expect(readStatus()).resolves.toMatchObject({
        acceptedRecipientCount: userIds.length, liveDispatch: { status: "pending" },
      })
      await vi.advanceTimersByTimeAsync(1)
      await backend.finishInProgressScheduledFunctions()
      await expect(readStatus()).resolves.toMatchObject({
        acceptedRecipientCount: userIds.length,
        liveDispatch: { status: "processed", offeredRecipientCount, offlineRecipientCount },
      })
      await expect(backend.query(api.notification.getNotificationByProjectReference, { projectId, reference }))
        .resolves.toBeNull()
    }

    expect(relay).toHaveBeenCalledTimes(3)
    expect((await outboxState()).quota).toMatchObject({ notificationSent: 103 })
  } finally {
    for (const socket of sockets) socket.disconnect()
    await instance.io.close()
  }
}, 15_000)
