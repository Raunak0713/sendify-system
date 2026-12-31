import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import type { NotificationPayload } from "../types"

const relay = vi.hoisted(() => ({
  deliver: (_payload: NotificationPayload) => {},
  refresh: () => {},
}))

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: ({ onNewNotification, onReconnect }: {
    onNewNotification: (payload: NotificationPayload, expiresAt: number) => void
    onReconnect: () => void
  }) => {
    relay.deliver = (payload) => onNewNotification(payload, Date.now() + 60_000)
    relay.refresh = onReconnect
    return () => {}
  },
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

function history(...ids: string[]) {
  return Response.json({
    success: true,
    notifications: ids.map((_id) => ({ _id, content: `Content for ${_id}` })),
  })
}

it("keeps the confirmed list, scroll position, and focused control through a reconnect refresh", async () => {
  let finishRefresh!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("first", "second"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishRefresh = resolve }))
    .mockResolvedValueOnce(history("first", "second", "third"))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="sync-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const list = await screen.findByRole("list", { name: "Notifications" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(2)

    const region = screen.getByRole("region", { name: "Notifications list" })
    const dismissSecond = screen.getAllByRole("button", { name: "Dismiss notification" })[1]
    dismissSecond.focus()
    region.scrollTop = 40

    await act(async () => { relay.refresh() })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))

    // The refresh is in flight: the rows, scroller, and focus stay mounted.
    expect(screen.queryByText("Loading notifications…")).toBeNull()
    expect(within(screen.getByRole("region", { name: "Notifications list" })).getAllByRole("listitem")).toHaveLength(2)
    expect(screen.getByRole("region", { name: "Notifications list" })).toBe(region)
    expect(region.scrollTop).toBe(40)
    expect(document.activeElement).toBe(dismissSecond)

    await act(async () => finishRefresh(history("first", "second", "third")))
    expect(await screen.findByText("Content for third")).toBeDefined()
    expect(region.isConnected).toBe(true)
    expect(region.scrollTop).toBe(40)
    expect(document.activeElement).toBe(dismissSecond)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("retains the list and offers a retry when a background refresh fails", async () => {
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("first"))
    .mockRejectedValueOnce(new Error("Temporary history failure"))
    .mockResolvedValueOnce(history("first", "recovered"))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="sync-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Content for first")).toBeDefined()
    const dismiss = screen.getByRole("button", { name: "Dismiss notification" })
    dismiss.focus()

    await act(async () => { relay.refresh() })
    const notice = await screen.findByText("Unable to load notifications. Please try again.")
    expect(notice.closest('[role="status"]')).toBeTruthy()
    expect(screen.getByText("Content for first")).toBeDefined()
    expect(screen.queryByText("Failed to load notifications")).toBeNull()
    expect(document.activeElement).toBe(dismiss)

    fireEvent.click(screen.getByRole("button", { name: "Retry loading notifications" }))
    expect(await screen.findByText("Content for recovered")).toBeDefined()
    expect(screen.queryByText("Unable to load notifications. Please try again.")).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(["relay first", "history first"])(
  "merges overlapping live and historical notifications in stable order (%s)",
  async (order) => {
    let finishHistory!: (response: Response) => void
    const fetchHistory = vi.fn(() => new Promise<Response>((resolve) => { finishHistory = resolve }))
    vi.stubGlobal("fetch", fetchHistory)

    try {
      render(<NotificationFeed userId="sync-fixture" getRecipientSession={session} />)
      fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
      await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

      const shared = { notificationId: "shared", content: "Content for shared" }
      await act(async () => {
        if (order === "relay first") relay.deliver(shared)
        relay.deliver({ notificationId: "live-only", content: "Content for live-only" })
      })
      await act(async () => finishHistory(history("shared", "history-only")))

      const list = await screen.findByRole("list", { name: "Notifications" })
      const rowIds = () => within(list).getAllByRole("listitem").map((row) =>
        within(row).getByRole("button", { name: "Dismiss notification" }).getAttribute("data-sendify-dismiss"),
      )
      const expected = ["live-only", "shared", "history-only"]
      expect(rowIds()).toEqual(expected)

      await act(async () => relay.deliver(shared))
      expect(rowIds()).toEqual(expected)
      expect(screen.getByRole("button", { name: "Notifications (3 notifications)" })).toBeDefined()
    } finally {
      vi.unstubAllGlobals()
    }
  },
)
