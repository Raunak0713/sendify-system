// @vitest-environment node

import { EventEmitter, once } from "node:events"
import type { AddressInfo } from "node:net"
import { io } from "socket.io-client"
import { expect, it, vi } from "vitest"
import { MAX_PUBLICATION_RECIPIENTS } from "../../sendify-socket/src/publication"
import { createRelay } from "../../sendify-socket/src/relay"
import { connect } from "./relay-fixture"

it.each(["http", "https"])("validates the relay payload before authorization and emits the deduplicated %s offer", async (scheme) => {
  const publisherToken = "fixture-publisher"
  const recipientSession = "a".repeat(43)
  const recipient = "r".repeat(256)
  const content = "m".repeat(280)
  const buttonText = "b".repeat(64)
  const buttonUrl = `${scheme}://fixture.test/`.padEnd(512, "a")
  const valid = {
    outboxId: "o".repeat(128),
    attempt: 1,
    projectId: "p".repeat(128),
    notificationId: "n".repeat(128),
    content,
    userIds: [recipient, recipient, ...Array.from({ length: MAX_PUBLICATION_RECIPIENTS - 2 }, (_, index) => `fixture-${index}`)],
    timestamp: Date.UTC(2026, 0, 1) + 0.25,
    buttonText,
    buttonUrl,
  }
  const authorizePublication = vi.fn(async () => true)
  const relay = createRelay({
    publisherToken, resolveRecipient: async () => ({
      projectId: valid.projectId, developerUserId: recipient, expiresAt: Date.now() + 30_000,
    }), authorizePublication,
  })
  const deadline = AbortSignal.timeout(5_000)
  try {
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: deadline })
    const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    const socket = io(url, {
      auth: { recipientSession }, autoConnect: false, transports: ["websocket"], reconnection: false,
    })
    const offers: unknown[] = []
    const delivery = new EventEmitter()
    socket.on("new-notification", (offer) => {
      offers.push(offer)
      delivery.emit("offer", offer)
    })
    const publish = (payload: unknown) => fetch(`${url}/send-notification`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${publisherToken}` },
      signal: deadline,
      body: JSON.stringify(payload),
    })
    try {
      await connect(socket)
      for (const [field, value] of Object.entries({
        outboxId: "   ",
        attempt: 0.5,
        projectId: "p".repeat(129),
        notificationId: null,
        content: "m".repeat(281),
        userIds: [...valid.userIds, recipient],
        timestamp: 9e15,
        buttonText: "",
        buttonUrl: buttonUrl + "x",
      })) {
        const response = await publish({ ...valid, [field]: value })
        expect(response.status, field).toBe(400)
        expect(await response.json()).toMatchObject({ code: "INVALID_PUBLICATION", retryable: false })
      }
      for (const payload of [
        null, [], { ...valid, schemaVersion: 2 }, { ...valid, userIds: ["  "] }, { ...valid, userIds: ["r".repeat(257)] },
        { ...valid, userIds: [1] }, { ...valid, userIds: [] }, { ...valid, content: " " },
        { ...valid, buttonUrl: undefined }, { ...valid, buttonText: buttonText + "x" },
        ...[
          "/details", "//fixture.test/details", "mailto:support@example.test", "https:fixture.test",
          "https:///fixture.test", "https://@fixture.test", "https://user:secret@fixture.test",
          "https://fixture.test/broken path",
        ].map((buttonUrl) => ({ ...valid, buttonUrl })),
      ]) {
        const response = await publish(payload)
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: "INVALID_PUBLICATION", retryable: false })
      }
      expect(authorizePublication).not.toHaveBeenCalled()
      expect(offers).toEqual([])

      const received = once(delivery, "offer", { signal: deadline })
      const response = await publish(valid)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        notificationId: valid.notificationId,
        routing: { offeredRecipientCount: 1, offlineRecipientCount: MAX_PUBLICATION_RECIPIENTS - 2 },
      })
      expect(authorizePublication).toHaveBeenCalledExactlyOnceWith({ ...valid, userIds: [...new Set(valid.userIds)] })
      const expected = { schemaVersion: 1, notificationId: valid.notificationId, content, timestamp: valid.timestamp, buttonText, buttonUrl }
      expect(await received).toEqual([expected])

      // A second valid offer serves as a delivery barrier on the same connection,
      // and preserves the legacy encoding for an optional action left blank.
      const following = { ...valid, notificationId: "next", userIds: [recipient], buttonText: "", buttonUrl: "" }
      const receivedFollowing = once(delivery, "offer", { signal: deadline })
      expect((await publish(following)).status).toBe(200)
      const [expectedFollowing] = await receivedFollowing
      expect(expectedFollowing).toMatchObject({ notificationId: "next", buttonText: "", buttonUrl: "" })
      expect(offers).toEqual([expected, expectedFollowing])
    } finally {
      socket.disconnect()
    }
  } finally {
    await relay.io.close()
  }
}, 7_000)
