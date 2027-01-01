// @vitest-environment node

import type { Socket } from "socket.io-client"
import { expect, it, vi } from "vitest"
import { api } from "../convex/_generated/api"
import { connect, startRelay } from "./relay-fixture"

function sessionEnded(socket: Socket) {
  const signal = vi.fn()
  socket.once("recipient-session-expired", signal)
  return new Promise<void>((resolve, reject) => {
    socket.once("disconnect", () => {
      if (signal.mock.calls.length === 1) resolve()
      else reject(new Error("Relay disconnected without a session expiration signal"))
    })
  })
}

it("removes expired and revoked memberships while an independently authorized tab keeps its room", async () => {
  const fixture = await startRelay()
  const { backend, relay, project, session, client } = fixture
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
  try {
    const { projectId } = await project("Recipient lifecycle")
    const expiresSoon = await session(projectId, "expires", 35)
    const revoked = await session(projectId, "revoke", 36)
    const unaffected = await session(projectId, "revoke", 37)
    await backend.run(async ({ db }) => {
      const row = await db.query("recipientSessions")
        .withIndex("by_digest", (q) => q.eq("tokenDigest", expiresSoon.tokenDigest)).unique()
      if (!row) throw new Error("Missing fixture recipient session")
      await db.patch(row._id, { expiresAt: Date.now() + 1_000 })
    })

    const expiredSocket = client({ recipientSession: expiresSoon.token })
    const revokedSocket = client({ recipientSession: revoked.token })
    const unaffectedSocket = client({ recipientSession: unaffected.token })
    await Promise.all([connect(expiredSocket), connect(revokedSocket), connect(unaffectedSocket)])
    const expiresRoom = JSON.stringify([projectId, "expires"])
    const revocationRoom = JSON.stringify([projectId, "revoke"])
    expect(relay.io.sockets.adapter.rooms.get(expiresRoom)).toEqual(new Set([expiredSocket.id]))
    expect(relay.io.sockets.adapter.rooms.get(revocationRoom)).toEqual(new Set([revokedSocket.id, unaffectedSocket.id]))

    const owner = backend.withIdentity({ subject: "relay-fixture-owner" })
    await expect(backend.mutation(api.recipientSession.revokeRecipientSession, {
      projectId, tokenDigest: revoked.tokenDigest,
    })).resolves.toBe(false)
    await expect(owner.mutation(api.recipientSession.revokeRecipientSession, {
      projectId, tokenDigest: revoked.tokenDigest,
    })).resolves.toBe(true)
    await expect(backend.action(api.notification.resolveRelayRecipientSession, {
      recipientSessionToken: revoked.token,
    })).resolves.toBeNull()

    const expiredDisconnect = sessionEnded(expiredSocket)
    await vi.advanceTimersByTimeAsync(999)
    expect(relay.io.sockets.adapter.rooms.has(expiresRoom)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await expiredDisconnect
    expect(relay.io.sockets.adapter.rooms.has(expiresRoom)).toBe(false)
    await expect(connect(expiredSocket)).rejects.toThrow("Unauthorized")

    const revokedDisconnect = sessionEnded(revokedSocket)
    await vi.advanceTimersByTimeAsync(29_000)
    await revokedDisconnect
    expect(relay.io.sockets.adapter.rooms.get(revocationRoom)).toEqual(new Set([unaffectedSocket.id]))
    await expect(connect(revokedSocket)).rejects.toThrow("Unauthorized")
    expect(relay.io.sockets.adapter.rooms.get(revocationRoom)).toEqual(new Set([unaffectedSocket.id]))

    const replacement = await session(projectId, "revoke", 38)
    revokedSocket.auth = { recipientSession: replacement.token }
    await connect(revokedSocket)
    expect(relay.io.sockets.adapter.rooms.get(revocationRoom)).toEqual(new Set([unaffectedSocket.id, revokedSocket.id]))
  } finally {
    await fixture.close()
    vi.useRealTimers()
  }
}, 15_000)
