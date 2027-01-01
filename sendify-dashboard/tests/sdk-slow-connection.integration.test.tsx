import { once } from "node:events"
import type { AddressInfo, Socket as TcpSocket } from "node:net"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { createRelay, MAX_PENDING_EVENTS } from "../../sendify-socket/src/relay"

it("recovers discarded live events from history after the relay closes a stalled connection", async () => {
  const projectId = "slow-project"
  const userId = "slow-recipient"
  const publisherToken = "fixture-publisher"
  const expiresAt = Date.now() + 60_000
  const deadline = AbortSignal.timeout(8_000)
  const relay = createRelay({
    publisherToken,
    frontendOrigin: window.location.origin,
    resolveRecipient: async () => ({ projectId, developerUserId: userId, expiresAt }),
    authorizePublication: async () => true,
  })
  const stored: { _id: string; _creationTime: number; content: string }[] = []
  const fetchNetwork = globalThis.fetch
  let feed: ReturnType<typeof render> | undefined

  try {
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: deadline })
    const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    vi.stubGlobal("fetch", async () => Response.json({
      success: true, notifications: stored.slice(-25).reverse(), nextCursor: null,
    }))

    // History is stored before the relay is called, as in a real send.
    async function send(index: number) {
      const id = `notice-${index}`
      stored.push({ _id: id, _creationTime: Date.now() + index, content: `Notice ${index}` })
      const response = await fetchNetwork(`${url}/send-notification`, {
        method: "POST",
        headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          outboxId: id, attempt: 1, projectId, notificationId: id, userIds: [userId], content: `Notice ${index}`,
        }),
      })
      expect(response.status).toBe(200)
      return (await response.json()).routing.offeredRecipientCount
    }

    const connection = once(relay.io, "connection", { signal: deadline })
    feed = render(<NotificationFeed
      userId={userId}
      projectId={projectId}
      getRecipientSession={async () => ({ recipientSession: "A".repeat(43), expiresAt })}
      baseUrl={url}
      socketUrl={url}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const [first] = await act(() => connection)
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    await vi.waitFor(() => expect(first.conn.transport.name).toBe("websocket"))

    // Hold the relay's outgoing bytes, as a network that stopped accepting data would.
    const tcp: TcpSocket = first.conn.transport.socket._socket
    tcp.cork()
    const reconnection = once(relay.io, "connection", { signal: deadline })
    let count = 0
    await act(async () => {
      while (await send(count++) === 1) expect(count).toBeLessThan(MAX_PENDING_EVENTS + 5)
    })
    expect(first.connected).toBe(false)
    const discarded = `Notice ${count - 1}`
    expect(screen.queryByText(discarded)).not.toBeInTheDocument()

    tcp.uncork()
    await act(() => reconnection)
    expect(await screen.findByText(discarded)).toBeInTheDocument()
    expect(screen.getAllByText(discarded)).toHaveLength(1)
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
  } finally {
    feed?.unmount()
    vi.unstubAllGlobals()
    await relay.close()
  }
}, 10_000)
