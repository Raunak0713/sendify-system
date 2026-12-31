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

it.each(["relay", "history"] as const)("deduplicates overlapping updates when %s settles first", async (first) => {
  let finishHistory!: (response: Response) => void
  const fetchHistory = vi.fn(() => new Promise<Response>((resolve) => { finishHistory = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="overlap-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

    const deliver = () => {
      act(() => {
        relay.deliver({ notificationId: "shared", content: "Content for shared" })
        relay.deliver({ notificationId: "live-only", content: "Content for live-only" })
        relay.deliver({ notificationId: "shared", content: "Conflicting replay" })
      })
    }

    if (first === "relay") deliver()
    await act(async () => finishHistory(history("shared", "historical")))
    if (first === "history") deliver()

    const list = screen.getByRole("list", { name: "Notifications" })
    expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Content for live-only",
      "Content for shared",
      "Content for historical",
    ])
    expect(screen.getByRole("button", { name: "Notifications (3 notifications)" })).toBeDefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it("retains a live arrival when reconnect replaces pending initial history", async () => {
  let finishInitial!: (response: Response) => void
  let finishRefresh!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishInitial = resolve }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishRefresh = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="reconnect-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

    await act(async () => {
      relay.deliver({ notificationId: "buffered", content: "Buffered relay row" })
      relay.refresh()
    })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    expect(fetchHistory.mock.calls[0][1].signal.aborted).toBe(true)

    await act(async () => finishRefresh(history("confirmed")))
    await act(async () => finishInitial(history("superseded")))

    const list = screen.getByRole("list", { name: "Notifications" })
    expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Buffered relay row",
      "Content for confirmed",
    ])
    expect(screen.getByRole("button", { name: "Notifications (2 notifications)" })).toBeDefined()
  } finally {
    vi.unstubAllGlobals()
  }
})
