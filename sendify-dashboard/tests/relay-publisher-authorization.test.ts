// @vitest-environment node

import { expect, it, vi } from "vitest"
import { api, internal } from "../convex/_generated/api"
import { connect, startRelay } from "./relay-fixture"

it("only fans out a matching, actively claimed publication from the configured publisher", async () => {
  const fixture = await startRelay()
  const { backend, project, session, client, job, claim, publish } = fixture
  try {
    const { projectId } = await project("Authorized project")
    const { projectId: otherProject } = await project("Other project")
    const recipient = "verified-subscriber"
    const { token } = await session(projectId, recipient, 25)
    const socket = client({ recipientSession: token })
    const deliveries: unknown[] = []
    socket.on("new-notification", (delivery) => deliveries.push(delivery))
    await connect(socket)

    const outboxId = await job(projectId, recipient, "Canonical fixture content")
    const first = await claim(outboxId)
    expect((await publish(first, null)).status).toBe(401)
    expect((await publish(first, token)).status).toBe(401)
    await expect(backend.action(api.outbox.authorizePublication, {
      publisherToken: token, publication: first,
    })).resolves.toBe(false)

    expect((await publish({ ...first, projectId: otherProject })).status).toBe(403)
    expect((await publish({ ...first, userIds: ["unassociated-recipient"] })).status).toBe(403)
    const changed = await publish({ ...first, content: "Different content" })
    expect(changed.status).toBe(403)
    expect(await changed.json()).toEqual({
      code: "PUBLICATION_FORBIDDEN", error: "Publication not authorized", retryable: false,
      requestId: changed.headers.get("X-Request-Id"),
    })

    await backend.run(({ db }) => db.patch(outboxId, { claimExpiresAt: Date.now() - 1 }))
    expect((await publish(first)).status).toBe(403)
    await backend.run(({ db }) => db.patch(outboxId, { nextAttemptAt: Date.now() - 1 }))
    const retry = await claim(outboxId)
    expect(retry).toMatchObject({ notificationId: first.notificationId, attempt: 2 })
    expect((await publish(first)).status).toBe(403)

    const delivered = new Promise((resolve) => socket.once("new-notification", resolve))
    const accepted = await publish(retry)
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({ notificationId: first.notificationId })
    const expected = { schemaVersion: 1, notificationId: first.notificationId, content: first.content, timestamp: first.timestamp }
    await expect(delivered).resolves.toEqual(expected)

    await backend.mutation(internal.outbox.complete, { outboxId, attempt: retry.attempt, published: true })
    expect((await publish(retry)).status).toBe(403)
    expect(deliveries).toEqual([expected])
  } finally {
    await fixture.close()
  }
})

it("acknowledges a recovered publication without offering the same notification twice", async () => {
  const fixture = await startRelay()
  const { backend, relay, relayUrl, project, session, client, job, claim, publish } = fixture
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
  try {
    const { projectId } = await project("Replay project")
    const recipient = "replay-recipient"
    const { token } = await session(projectId, recipient, 27)
    const socket = client({ recipientSession: token })
    const deliveries: unknown[] = []
    socket.on("new-notification", (delivery) => deliveries.push(delivery))
    await connect(socket)

    const outboxId = await job(projectId, recipient, "Offer once")
    const first = await claim(outboxId)
    const firstDelivery = new Promise((resolve) => socket.once("new-notification", resolve))
    expect((await publish(first)).status).toBe(200)
    await firstDelivery
    const recipientSocket = socket.id && relay.io.sockets.sockets.get(socket.id)
    if (!recipientSocket) throw new Error("Expected the fixture recipient to be connected")
    for (const room of recipientSocket.rooms) {
      if (room !== recipientSocket.id) await recipientSocket.leave(room)
    }

    // Simulate a stopped worker after the relay offered the notification but before completion.
    const expiredAt = Date.now() - 1
    await backend.run(({ db }) => db.patch(outboxId, { claimExpiresAt: expiredAt, nextAttemptAt: expiredAt }))
    await backend.action(internal.outbox.dispatch, { outboxId })
    await backend.mutation(internal.outbox.complete, { outboxId, attempt: first.attempt, published: false })

    const barrierReceived = new Promise((resolve) => socket.once("fixture-replay-barrier", resolve))
    relay.io.emit("fixture-replay-barrier")
    await barrierReceived
    expect(deliveries).toEqual([{
      schemaVersion: 1,
      notificationId: first.notificationId, content: first.content, timestamp: first.timestamp,
    }])
    const published = await backend.run(({ db }) => db.get(outboxId))
    expect(published).toMatchObject({
      attempts: 2,
      publishedAt: expect.any(Number),
      routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
    })
    expect(published?.nextAttemptAt).toBeUndefined()
    expect(published?.failure).toBeUndefined()
  } finally {
    await fixture.close()
  }
})
