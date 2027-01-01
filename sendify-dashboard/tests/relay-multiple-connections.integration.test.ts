// @vitest-environment node

import { once } from "node:events"
import { expect, it, vi } from "vitest"
import { connect, startRelay } from "./relay-fixture"

it.each(["first", "second"])("keeps the other recipient connection subscribed when the %s tab closes", async (closingTab) => {
  const { relay, project, session, client, job, claim, publish, close } = await startRelay()
  try {
    const { projectId } = await project("Multiple connections")
    const recipient = "shared-recipient"
    const firstSession = await session(projectId, recipient, 41)
    const secondSession = await session(projectId, recipient, 42)
    const first = client({ recipientSession: firstSession.token })
    const second = client({ recipientSession: secondSession.token })
    const firstOffers = vi.fn()
    const secondOffers = vi.fn()
    first.on("new-notification", firstOffers)
    second.on("new-notification", secondOffers)
    await Promise.all([connect(first), connect(second)])

    const room = JSON.stringify([projectId, recipient])
    expect(relay.io.sockets.adapter.rooms.get(room)).toEqual(new Set([first.id, second.id]))
    const initial = await claim(await job(projectId, recipient, "Both tabs should see this"))
    const following = await claim(await job(projectId, recipient, "Both tabs should still be connected"))
    for (const publication of [initial, following]) {
      const response = await publish(publication)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
      })
    }
    const offered = [initial, following].map(({ notificationId }) => [
      expect.objectContaining({ notificationId }),
    ])
    await vi.waitFor(() => {
      expect(firstOffers.mock.calls).toEqual(offered)
      expect(secondOffers.mock.calls).toEqual(offered)
    })

    const [closing, remaining, remainingOffers] = closingTab === "first"
      ? [first, second, secondOffers] as const
      : [second, first, firstOffers] as const
    const closingSocket = closing.id && relay.io.sockets.sockets.get(closing.id)
    if (!closingSocket) throw new Error("Closing tab did not have a relay connection")
    const disconnected = once(closingSocket, "disconnect", { signal: AbortSignal.timeout(2_000) })
    closing.disconnect()
    await disconnected
    expect(relay.io.sockets.adapter.rooms.get(room)).toEqual(new Set([remaining.id]))

    const next = await claim(await job(projectId, recipient, "Only the remaining tab should see this"))
    const response = await publish(next)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
    })
    await vi.waitFor(() => {
      expect(remainingOffers.mock.calls).toEqual([
        ...offered,
        [expect.objectContaining({ notificationId: next.notificationId })],
      ])
    })
  } finally {
    await close()
  }
})
