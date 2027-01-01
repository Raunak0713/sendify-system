import { once } from "node:events"
import { request } from "node:http"
import type { AddressInfo } from "node:net"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { createRelay } from "../../sendify-socket/src/relay"

it("reauthorizes the feed after transport loss and leaves the recipient room on unmount", async () => {
  const firstToken = "A".repeat(43)
  const replacementToken = "B".repeat(43)
  const projectId = "reconnect-project"
  const userId = "reconnect-recipient"
  const publisherToken = "fixture-publisher"
  const expiresAt = Date.now() + 60_000
  const scope = { projectId, developerUserId: userId, expiresAt }
  const getRecipientSession = vi.fn()
    .mockResolvedValueOnce({ recipientSession: firstToken, expiresAt })
    .mockResolvedValue({ recipientSession: replacementToken, expiresAt })
  const resolveRecipient = vi.fn(async (token: string) =>
    token === firstToken || token === replacementToken ? scope : null,
  )
  const relay = createRelay({
    publisherToken,
    frontendOrigin: window.location.origin,
    resolveRecipient,
    authorizePublication: async () => true,
  })
  const fetchHistory = vi.fn(async () => Response.json({ success: true, notifications: [] }))
  const deadline = AbortSignal.timeout(8_000)
  let feed: ReturnType<typeof render> | undefined

  try {
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: deadline })
    const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    vi.stubGlobal("fetch", fetchHistory)

    async function publish(id: string, content: string) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const publication = request(`${url}/send-notification`, {
          method: "POST",
          headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
          signal: deadline,
        }, (response) => {
          response.on("error", reject)
          response.once("end", () => resolve(response.statusCode))
          response.resume()
        })
        publication.on("error", reject)
        publication.end(JSON.stringify({
          outboxId: id, attempt: 1, projectId, notificationId: id, userIds: [userId], content,
        }))
      })
      expect(status).toBe(200)
    }

    const firstConnection = once(relay.io, "connection", { signal: deadline })
    feed = render(<NotificationFeed
      userId={userId}
      projectId={projectId}
      getRecipientSession={getRecipientSession}
      baseUrl={url}
      socketUrl={url}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const [first] = await act(() => firstConnection)
    expect(resolveRecipient.mock.calls).toEqual([[firstToken]])
    await act(() => publish("before-recovery", "Live before reconnect"))
    expect(await screen.findByText("Live before reconnect")).toBeInTheDocument()

    const replacementConnection = once(relay.io, "connection", { signal: deadline })
    const [replacement] = await act(async () => {
      first.conn.close()
      return replacementConnection
    })
    expect(replacement.id).not.toBe(first.id)
    expect(resolveRecipient.mock.calls).toEqual([[firstToken], [replacementToken]])
    await act(() => vi.waitFor(() => expect(fetchHistory).toHaveBeenCalledWith(
      `${url}/api/v1/get-notifications`,
      expect.objectContaining({ headers: { Authorization: `Bearer ${replacementToken}` } }),
    )))

    await act(() => publish("after-recovery", "Live after reconnect"))
    expect(await screen.findByText("Live after reconnect")).toBeInTheDocument()
    expect(screen.getAllByText("Live after reconnect")).toHaveLength(1)

    const disconnected = once(replacement, "disconnect", { signal: deadline })
    feed.unmount()
    await disconnected
    expect(relay.io.sockets.sockets.size).toBe(0)
    expect(relay.io.sockets.adapter.rooms.size).toBe(0)
  } finally {
    feed?.unmount()
    vi.unstubAllGlobals()
    await relay.io.close()
  }
}, 10_000)
