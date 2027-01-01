// @vitest-environment node

import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { expect, it, vi } from "vitest"
import { createRelay } from "../../sendify-socket/src/relay"
import { isNotificationRequestId } from "../lib/notification-telemetry"
import { readRelayError } from "../lib/relay-publication"

it("returns stable publisher outcomes and an opaque reference across transport errors and success", async () => {
  const publisherToken = "fixture-publisher"
  const incomingId = "00000000-0000-4000-8000-000000000001"
  const publication = {
    outboxId: "outbox", attempt: 1, projectId: "project", notificationId: "notification",
    userIds: ["recipient"], content: "Fixture payload marker",
  }
  const authorizePublication = vi.fn()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("Fixture dependency marker"))
    .mockResolvedValue(true)
  const relay = createRelay({
    publisherToken, frontendOrigin: "http://localhost", resolveRecipient: async () => null, authorizePublication,
  })
  const deadline = AbortSignal.timeout(5_000)

  try {
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: deadline })
    const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}/send-notification`
    const publish = (body: string, token?: string) => fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Request-Id": incomingId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal: deadline,
    })

    const inputs = [
      { status: 401, code: "PUBLISHER_UNAUTHORIZED", body: JSON.stringify(publication) },
      { status: 400, code: "INVALID_PUBLICATION", body: JSON.stringify({ ...publication, notificationId: "" }), publisherToken },
      { status: 400, code: "INVALID_PUBLICATION", body: "${", publisherToken },
      { status: 413, code: "INVALID_PUBLICATION", body: JSON.stringify({ ...publication, content: "a".repeat(210_000) }), publisherToken },
      { status: 403, code: "PUBLICATION_FORBIDDEN", body: JSON.stringify(publication), publisherToken },
      { status: 503, code: "RELAY_UNAVAILABLE", body: JSON.stringify(publication), publisherToken },
    ]
    for (const input of inputs) {
      const response = await publish(input.body, input.publisherToken)
      expect(response.status).toBe(input.status)
      const requestId = response.headers.get("X-Request-Id")
      expect(isNotificationRequestId(requestId ?? undefined)).toBe(true)
      if (input.publisherToken) expect(requestId).toBe(incomingId)
      else expect(requestId).not.toBe(incomingId)
      const body = await response.json()
      expect(body).toEqual({ code: input.code, retryable: input.status === 503, requestId, error: expect.any(String) })
      expect(readRelayError(body, response.status)).toBe(input.code)
      expect(JSON.stringify(body)).not.toContain("Fixture")
    }

    expect(authorizePublication).toHaveBeenCalledTimes(2)
    const success = await publish(JSON.stringify(publication), publisherToken)
    expect(success.status).toBe(200)
    expect(success.headers.get("X-Request-Id")).toBe(incomingId)
    expect(await success.json()).toMatchObject({
      notificationId: publication.notificationId, routing: { offeredRecipientCount: 0, offlineRecipientCount: 1 },
    })
  } finally {
    await relay.io.close()
  }
}, 7_000)
