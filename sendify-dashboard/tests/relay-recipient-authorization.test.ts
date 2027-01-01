// @vitest-environment node

import { expect, it, vi } from "vitest"
import { connect, startRelay } from "./relay-fixture"

it("joins the verified session room and replaces it with fresh authorization on reconnect", async () => {
  const fixture = await startRelay()
  const { backend, relay, project, session, client, job, claim, publish } = fixture
  try {
    const { projectId } = await project("Recipient project")
    const { token: first } = await session(projectId, "first-recipient", 26)
    const { token: second } = await session(projectId, "second-recipient", 27)
    const expired = await session(projectId, "expired-recipient", 28)
    await backend.run(async ({ db }) => {
      const stored = await db.query("recipientSessions")
        .withIndex("by_digest", (q) => q.eq("tokenDigest", expired.tokenDigest)).unique()
      if (!stored) throw new Error("Fixture session was not persisted")
      await db.patch(stored._id, { expiresAt: Date.now() - 1 })
    })

    await expect(connect(client())).rejects.toThrow("Unauthorized")
    await expect(connect(client({ recipientSession: expired.token }))).rejects.toThrow("Unauthorized")
    expect(relay.io.sockets.adapter.rooms.size).toBe(0)

    const socket = client({ recipientSession: first, developerUserId: "second-recipient" })
    await connect(socket)
    const firstRoom = JSON.stringify([projectId, "first-recipient"])
    const secondRoom = JSON.stringify([projectId, "second-recipient"])
    expect(relay.io.sockets.adapter.rooms.get(firstRoom)).toEqual(new Set([socket.id]))
    expect(relay.io.sockets.adapter.rooms.has(secondRoom)).toBe(false)

    const original = relay.io.sockets.sockets.get(socket.id!)
    if (!original) throw new Error("Fixture connection was not registered")
    const disconnected = new Promise<void>((resolve) => original.once("disconnect", () => resolve()))
    socket.disconnect()
    await disconnected
    expect(relay.io.sockets.adapter.rooms.has(firstRoom)).toBe(false)

    socket.auth = { recipientSession: second }
    await connect(socket)
    expect(relay.io.sockets.adapter.rooms.get(secondRoom)).toEqual(new Set([socket.id]))
    expect(relay.io.sockets.adapter.rooms.has(firstRoom)).toBe(false)

    const received = vi.fn()
    socket.on("new-notification", received)
    const old = await claim(await job(projectId, "first-recipient", "Previous scope"))
    const current = await claim(await job(projectId, "second-recipient", "Current scope"))
    expect((await publish(old)).status).toBe(200)
    expect((await publish(current)).status).toBe(200)
    await vi.waitFor(() => expect(received.mock.calls).toEqual([[{
      schemaVersion: 1, notificationId: current.notificationId, content: "Current scope", timestamp: current.timestamp,
    }]]))
  } finally {
    await fixture.close()
  }
})
