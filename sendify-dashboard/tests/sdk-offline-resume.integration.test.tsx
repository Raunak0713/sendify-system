import { once } from "node:events"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { fetchAction } from "convex/nextjs"
import { NextRequest } from "next/server"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { POST as sendNotification } from "../app/api/v1/send-notifications/route"
import type { Id } from "../convex/_generated/dataModel"
import { startRelay } from "./relay-fixture"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

it("recovers a durably accepted send once after reconnecting to the recipient room", async () => {
  const { backend, relay, relayUrl, project, session, close } = await startRelay()
  const serviceKey = "offline-resume-fixture-send-key"
  const recipient = "offline-resume-recipient"
  const deadline = AbortSignal.timeout(10_000)
  const replacementAllowed = Promise.withResolvers<void>()
  const historyRequested = Promise.withResolvers<void>()
  const historyAllowed = Promise.withResolvers<void>()
  let feed: ReturnType<typeof render> | undefined

  try {
    const { projectId } = await project("Offline resume")
    const { token: initialToken } = await session(projectId, recipient, 43)
    const { token: replacementToken } = await session(projectId, recipient, 44)
    await backend.run(({ db }) => db.patch(projectId, { APIKEY: serviceKey }))
    vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
    vi.mocked(fetchAction).mockImplementation((...parameters) => {
      const [reference, args = {}] = parameters
      return backend.action(reference, args)
    })

    const getRecipientSession = vi.fn()
      .mockResolvedValueOnce({ recipientSession: initialToken, expiresAt: Date.now() + 60_000 })
      .mockImplementation(async () => {
        await replacementAllowed.promise
        return { recipientSession: replacementToken, expiresAt: Date.now() + 60_000 }
      })
    const fetchNetwork = globalThis.fetch
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      const { signal, ...requestOptions } = init ?? {}
      if (signal?.aborted) throw signal.reason
      // JSDOM's AbortSignal belongs to a different realm than Node's Fetch API.
      if (new URL(url).pathname !== "/api/v1/get-notifications") return fetchNetwork(input, requestOptions)
      const request = new Request(url, requestOptions)
      if (request.headers.get("Authorization") === `Bearer ${replacementToken}`) {
        historyRequested.resolve()
        await historyAllowed.promise
      }
      return readHistory(request)
    })

    async function accept(content: string, idempotencyKey: string) {
      const response = await sendNotification(new NextRequest(`${relayUrl}/api/v1/send-notifications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": serviceKey,
          "X-Project-ID": projectId,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ projectId, userIds: [recipient], content }),
      }))
      expect(response.status).toBe(200)
      const receipt: { notificationId: Id<"notifications"> } = await response.json()
      expect(receipt).toMatchObject({ success: true, delivery: "queued", notificationId: expect.any(String) })
      return receipt.notificationId
    }

    function dispatchHistory(notificationId: Id<"notifications">) {
      return backend.run(({ db }) => db.query("notificationOutbox")
        .withIndex("by_notification", (q) => q.eq("notificationId", notificationId)).unique())
    }

    const baselineId = await accept("Cached baseline", "resume-baseline")
    await vi.waitFor(async () => {
      expect(await dispatchHistory(baselineId)).toMatchObject({ publishedAt: expect.any(Number) })
    })
    const connected = once(relay.io, "connection", { signal: deadline })
    feed = render(<NotificationFeed
      userId={recipient}
      projectId={projectId}
      getRecipientSession={getRecipientSession}
      baseUrl={relayUrl}
      socketUrl={relayUrl}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const [first] = await act(() => connected)
    const panel = within(feed.container)
    expect(await panel.findByText("Live updates on")).toBeInTheDocument()
    expect(panel.getByText("Cached baseline")).toBeInTheDocument()

    await act(async () => first.conn.close())
    await waitFor(() => {
      expect(panel.getByRole("status", { name: "Live notification connection" }))
        .toHaveTextContent("Live updates temporarily offline")
    })
    expect(panel.getByText("Cached baseline")).toBeInTheDocument()
    const room = JSON.stringify([projectId, recipient])
    expect(relay.io.sockets.adapter.rooms.has(room)).toBe(false)
    const missedId = await accept("Accepted during transport loss", "resume-missed")
    await vi.waitFor(async () => {
      expect(await dispatchHistory(missedId)).toMatchObject({
        publishedAt: expect.any(Number),
        routing: { offeredRecipientCount: 0, offlineRecipientCount: 1 },
      })
    })
    expect(panel.queryByText("Accepted during transport loss")).not.toBeInTheDocument()

    const reconnected = once(relay.io, "connection", { signal: deadline })
    replacementAllowed.resolve()
    const [replacement] = await act(() => reconnected)
    expect(replacement.id).not.toBe(first.id)
    expect(replacement.handshake.auth.recipientSession).toBe(replacementToken)
    expect(relay.io.sockets.adapter.rooms.get(room)).toEqual(new Set([replacement.id]))
    await act(() => Promise.race([historyRequested.promise, once(deadline, "abort").then(() => {
      throw new Error("Reconnect did not request durable history")
    })]))
    expect(panel.getByText("Syncing live updates")).toBeInTheDocument()
    expect(panel.getByText("Cached baseline")).toBeInTheDocument()
    expect(panel.queryByText("Live updates on")).not.toBeInTheDocument()
    expect(panel.queryByText("Accepted during transport loss")).not.toBeInTheDocument()

    await act(async () => historyAllowed.resolve())
    expect(await panel.findByText("Live updates on")).toBeInTheDocument()
    const recovered = panel.getAllByText("Accepted during transport loss")
    expect(recovered).toHaveLength(1)
    expect(recovered[0]?.closest("[data-sendify-row]")).toHaveAttribute("data-sendify-row", missedId)
    expect(panel.getByText("Cached baseline")).toBeInTheDocument()
  } finally {
    feed?.unmount()
    replacementAllowed.resolve()
    historyAllowed.resolve()
    vi.unstubAllGlobals()
    await close()
  }
}, 12_000)
