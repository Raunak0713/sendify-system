// @vitest-environment node

import { once } from "node:events"
import { expect, it } from "vitest"
import { connect, startRelay } from "./relay-fixture"

it("keeps one verified recipient room per connection and cleans up only the departing socket", async () => {
  const fixture = await startRelay()
  const { relay, project, session, client } = fixture
  try {
    const { projectId: firstProject } = await project("First routing project")
    const { projectId: secondProject } = await project("Second routing project")
    const recipient = "same-recipient"
    const [first, second, third] = await Promise.all([
      session(firstProject, recipient, 61),
      session(firstProject, recipient, 62),
      session(secondProject, recipient, 63),
    ])
    const closing = client({ recipientSession: first.token })
    const remaining = client({ recipientSession: second.token })
    const other = client({ recipientSession: third.token })
    await Promise.all([closing, remaining, other].map(connect))

    function serverSocket({ id }: ReturnType<typeof client>) {
      const socket = id && relay.io.sockets.sockets.get(id)
      if (!socket) throw new Error("Fixture connection was not registered")
      return socket
    }
    const departing = serverSocket(closing)
    const peer = serverSocket(remaining)
    const separate = serverSocket(other)
    const firstRoom = JSON.stringify([firstProject, recipient])
    const secondRoom = JSON.stringify([secondProject, recipient])
    expect(departing.rooms).toEqual(new Set([departing.id, firstRoom]))
    expect(peer.rooms).toEqual(new Set([peer.id, firstRoom]))
    expect(separate.rooms).toEqual(new Set([separate.id, secondRoom]))

    const { rooms, sids } = relay.io.sockets.adapter
    expect(rooms.size).toBe(5)
    expect(rooms.get(firstRoom)).toEqual(new Set([departing.id, peer.id]))
    expect(rooms.get(secondRoom)).toEqual(new Set([separate.id]))

    const disconnected = once(departing, "disconnect", { signal: AbortSignal.timeout(2_000) })
    closing.disconnect()
    await disconnected

    expect(sids.has(departing.id)).toBe(false)
    expect(rooms.has(departing.id)).toBe(false)
    expect(rooms.get(firstRoom)).toEqual(new Set([peer.id]))
    expect(rooms.get(secondRoom)).toEqual(new Set([separate.id]))
    expect(rooms.size).toBe(4)
  } finally {
    await fixture.close()
  }
})
