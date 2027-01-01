import { once } from "node:events"
import { request } from "node:http"
import type { AddressInfo } from "node:net"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
  const anchor = { _id: "prior-history", content: "Prior history" }
  let releaseCatchUp!: () => void
  let catchUpStarted!: () => void
  const catchUpGate = new Promise<void>((resolve) => { releaseCatchUp = resolve })
  const waitingForCatchUp = new Promise<void>((resolve) => { catchUpStarted = resolve })
  let failedCatchUp = false
  const fetchHistory = vi.fn(async (url: string, options: RequestInit) => {
    if (new Headers(options.headers).get("Authorization") === `Bearer ${replacementToken}` &&
        !new URL(url).searchParams.has("cursor")) {
      if (!failedCatchUp) {
        catchUpStarted()
        await catchUpGate
        failedCatchUp = true
        return new Response(null, { status: 503 })
      }
      return Response.json({
        success: true, notifications: [{ _id: "offline", content: "Recovered offline item" }],
        nextCursor: "older-page",
      })
    }
    return Response.json({ success: true, notifications: [anchor] })
  })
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
    expect(screen.getByText("Connecting to live updates")).toBeInTheDocument()
    expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()
    const [first] = await act(() => firstConnection)
    expect(resolveRecipient.mock.calls).toEqual([[firstToken]])
    expect(await screen.findByText("Prior history")).toBeInTheDocument()
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    expect(screen.getByRole("status", { name: "Live notification connection" })).toBeEmptyDOMElement()
    await act(() => publish("before-recovery", "Live before reconnect"))
    expect(await screen.findByText("Live before reconnect")).toBeInTheDocument()

    const room = JSON.stringify([projectId, userId])
    const adapter = relay.io.sockets.adapter
    const addAll = adapter.addAll.bind(adapter)
    let releaseJoin!: () => void
    let joining!: () => void
    const joinStarted = new Promise<void>((resolve) => { joining = resolve })
    const joinGate = new Promise<void>((resolve) => { releaseJoin = resolve })
    vi.spyOn(adapter, "addAll").mockImplementation((id, rooms) => {
      if (!rooms.has(room)) return addAll(id, rooms)
      joining()
      return joinGate.then(() => addAll(id, rooms))
    })
    const replacementConnection = once(relay.io, "connection", { signal: deadline })
    let acknowledged = false
    void replacementConnection.then(() => { acknowledged = true }, () => {})
    try {
      first.conn.close()
      await waitFor(() => {
        expect(screen.getByRole("status", { name: "Live notification connection" }))
          .toHaveTextContent("Live updates temporarily offline")
      })
      await act(() => Promise.race([joinStarted, replacementConnection]))
      expect(acknowledged).toBe(false)
      expect(screen.getByText("Connecting to live updates")).toBeInTheDocument()
      expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()
    } finally {
      releaseJoin()
    }
    const [replacement] = await act(() => replacementConnection)
    expect(replacement.id).not.toBe(first.id)
    expect(resolveRecipient.mock.calls).toEqual([[firstToken], [replacementToken]])
    expect(adapter.rooms.get(room)?.has(replacement.id)).toBe(true)
    await act(() => waitingForCatchUp)
    try {
      expect(screen.getByText("Syncing live updates")).toBeInTheDocument()
      expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()
    } finally {
      releaseCatchUp()
    }
    expect(await screen.findByText("Unable to load notifications. Please try again.")).toBeInTheDocument()
    expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry loading notifications", hidden: true }))
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    expect(await screen.findByText("Recovered offline item")).toBeInTheDocument()
    expect(screen.getAllByText("Recovered offline item")).toHaveLength(1)
    expect(screen.getByText("Prior history")).toBeInTheDocument()
    expect(fetchHistory).toHaveBeenCalledWith(
      `${url}/api/v1/get-notifications?cursor=older-page`,
      expect.objectContaining({ headers: { Authorization: `Bearer ${replacementToken}` } }),
    )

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
