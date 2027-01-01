// @vitest-environment node

import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { expect, it, vi } from "vitest"
import { createRelay, type Publication } from "../../sendify-socket/src/relay"
import { readRelayError } from "../lib/relay-publication"

type RelayOptions = Parameters<typeof createRelay>[0]

async function startRelay(
  publicationBudget: NonNullable<RelayOptions["publicationBudget"]>,
  authorizePublication: RelayOptions["authorizePublication"],
) {
  const publisherToken = "fixture-publisher"
  const relay = createRelay({
    publisherToken, frontendOrigin: "http://localhost", resolveRecipient: async () => null,
    authorizePublication, publicationBudget,
  })
  relay.server.listen(0, "127.0.0.1")
  await once(relay.server, "listening", { signal: AbortSignal.timeout(3_000) })
  const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}/send-notification`

  function publish(projectId: string, notificationId: string, userIds = ["reader"]) {
    const publication = {
      outboxId: `outbox-${notificationId}`, attempt: 1, projectId, notificationId, userIds, content: "Fixture",
    }
    return fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(publication),
      signal: AbortSignal.timeout(3_000),
    })
  }
  return { relay, publish }
}

async function expectOverloaded(response: Response, status: 429 | 503, retryAfter: string) {
  const body = await response.json()
  expect(response.status).toBe(status)
  expect(response.headers.get("Retry-After")).toBe(retryAfter)
  expect(body).toMatchObject({ code: "RELAY_OVERLOADED", retryable: true })
  expect(readRelayError(body, status)).toBe("RELAY_OVERLOADED")
}

it("limits recipient work per project and publisher requests per window before authorization", async () => {
  vi.useFakeTimers({ toFake: ["performance"] })
  const authorizePublication = vi.fn(async () => true)
  const { relay, publish } = await startRelay({
    windowMs: 10_000, publisherRequests: 3, projectRecipients: 2,
  }, authorizePublication)
  try {
    expect((await publish("first-project", "first-publication", ["reader", "second-reader"])).status).toBe(200)
    await expectOverloaded(await publish("first-project", "deferred-publication"), 429, "10")
    expect((await publish("second-project", "other-publication")).status).toBe(200)
    await expectOverloaded(await publish("second-project", "publisher-limited"), 429, "10")
    expect(authorizePublication).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(10_000)
    expect((await publish("first-project", "deferred-publication")).status).toBe(200)
    expect(authorizePublication).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
    await relay.io.close()
  }
})

it("lets another project complete while one project fills its concurrent allowance", async () => {
  const first = Promise.withResolvers<boolean>()
  const second = Promise.withResolvers<boolean>()
  const authorizePublication = vi.fn(async ({ notificationId }: Publication) => {
    if (notificationId === "held-first") return first.promise
    if (notificationId === "held-second") return second.promise
    return true
  })
  const { relay, publish } = await startRelay({
    concurrentPublications: 2, concurrentPerProject: 1,
  }, authorizePublication)
  const heldFirst = publish("first-project", "held-first")
  let heldSecond: Promise<Response> | undefined
  try {
    await vi.waitFor(() => expect(authorizePublication).toHaveBeenCalledTimes(1))
    await expectOverloaded(await publish("first-project", "project-concurrency"), 429, "1")
    expect((await publish("second-project", "independent")).status).toBe(200)

    heldSecond = publish("second-project", "held-second")
    await vi.waitFor(() => expect(authorizePublication).toHaveBeenCalledTimes(3))
    await expectOverloaded(await publish("third-project", "relay-concurrency"), 503, "1")
    expect(authorizePublication).toHaveBeenCalledTimes(3)

    first.resolve(false)
    expect((await heldFirst).status).toBe(403)
    expect((await publish("third-project", "relay-concurrency")).status).toBe(200)
  } finally {
    first.resolve(true)
    second.resolve(true)
    await Promise.allSettled([heldFirst, heldSecond])
    await relay.io.close()
  }
})
