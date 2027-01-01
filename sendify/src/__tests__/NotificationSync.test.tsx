import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { parseLiveNotification, type OrderedNotification } from "../payloads"

const relay = vi.hoisted(() => ({
  deliver: (_payload: OrderedNotification) => {},
  refresh: () => {},
}))

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: ({ onNewNotification, onReconnect }: {
    onNewNotification: (payload: OrderedNotification, expiresAt: number) => void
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
      const expected = ["shared", "live-only", "history-only"]
      expect(rowIds()).toEqual(expected)

      await act(async () => relay.deliver(shared))
      expect(rowIds()).toEqual(expected)
      expect(screen.getByRole("button", { name: "Notifications (3 notifications)" })).toBeDefined()
    } finally {
      vi.unstubAllGlobals()
    }
  },
)

it("carries live arrivals and confirmed removals across a superseded history request", async () => {
  let finishFirstRefresh!: (response: Response) => void
  let finishSecondRefresh!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("dismissed", "history-only"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishFirstRefresh = resolve }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishSecondRefresh = resolve }))
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => (
    url.endsWith("/delete-notifications")
      ? Promise.resolve(Response.json({ success: true }))
      : fetchHistory(url, options)
  ))

  try {
    render(<NotificationFeed userId="sync-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const rowToDismiss = (await screen.findByText("Content for dismissed")).closest("li")!

    await act(async () => { relay.refresh() })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    await act(async () => relay.deliver({ notificationId: "live-only", content: "Content for live-only" }))
    fireEvent.click(within(rowToDismiss).getByRole("button", { name: "Dismiss notification" }))
    await waitFor(() => expect(screen.queryByText("Content for dismissed")).toBeNull())

    await act(async () => { relay.refresh() })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(3))
    expect(fetchHistory.mock.calls[1][1].signal.aborted).toBe(true)
    await act(async () => finishSecondRefresh(history("dismissed", "history-only", "second-snapshot")))
    await act(async () => finishFirstRefresh(history("first-snapshot")))

    expect(screen.getByText("Content for live-only")).toBeDefined()
    expect(screen.getByText("Content for history-only")).toBeDefined()
    expect(screen.getByText("Content for second-snapshot")).toBeDefined()
    expect(screen.queryByText("Content for first-snapshot")).toBeNull()
    expect(screen.queryByText("Content for dismissed")).toBeNull()
    expect(screen.getByRole("button", { name: "Notifications (3 notifications)" })).toBeDefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  { snapshot: "includes the ID", ids: ["shared"] },
  { snapshot: "omits the ID", ids: [] },
])("keeps one persisted row after two relay repeats when the snapshot $snapshot", async ({ ids }) => {
  let finishRefresh!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("shared"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishRefresh = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="sync-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    await screen.findByText("Content for shared")
    const list = screen.getByRole("list", { name: "Notifications" })
    const expectPersistedRow = () => {
      expect(within(list).getAllByRole("listitem")).toHaveLength(1)
      expect(within(list).getByText("Content for shared")).toBeDefined()
      expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
    }

    await act(async () => { relay.refresh() })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    for (const content of ["Replayed content", "Second replay"]) {
      await act(async () => relay.deliver({ notificationId: "shared", content }))
      expectPersistedRow()
    }

    await act(async () => finishRefresh(history(...ids)))
    expectPersistedRow()
  } finally {
    vi.unstubAllGlobals()
  }
})

it("finishes the opening snapshot before running one subscription catch-up", async () => {
  let finishOpening!: (response: Response) => void
  let finishCatchUp!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishOpening = resolve }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishCatchUp = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="opening-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))
    await act(async () => {
      relay.refresh()
      relay.refresh()
    })
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    expect(fetchHistory.mock.calls[0][1].signal.aborted).toBe(false)
    expect(screen.getByText("Loading notifications…", { selector: "p" })).toBeDefined()

    await act(async () => finishOpening(history("opening")))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    expect(screen.getByText("Content for opening")).toBeDefined()
    expect(screen.queryByText("Loading notifications…")).toBeNull()

    await act(async () => finishCatchUp(history("gap", "opening")))
    expect(screen.getByText("Content for gap")).toBeDefined()
    expect(screen.getAllByText("Content for opening")).toHaveLength(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([true, false])("reconciles a pending dismissal across stale history (confirmed: %s)", async (confirmed) => {
  let finishDismissal!: (response: Response) => void
  let finishStale!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("pending"))
    .mockResolvedValueOnce(history("newer"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishStale = resolve }))
    .mockImplementation(async () => history("newer", "pending"))
  vi.stubGlobal("fetch", (url: string) => url.endsWith("/delete-notifications")
    ? new Promise<Response>((resolve) => { finishDismissal = resolve })
    : fetchHistory())

  try {
    const feed = render(<NotificationFeed userId="pending-dismissal" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const row = (await screen.findByText("Content for pending")).closest("li")!
    const dismiss = within(row).getByRole("button", { name: "Dismiss notification" })
    dismiss.focus()
    fireEvent.click(dismiss)

    await act(async () => { relay.refresh() })
    await screen.findByText("Content for newer")
    expect(dismiss.getAttribute("aria-busy")).toBe("true")
    expect(document.activeElement).toBe(dismiss)

    await act(async () => { relay.refresh() })
    await act(async () => finishDismissal(Response.json({ success: confirmed })))
    await act(async () => finishStale(history("pending", "newer")))
    await act(async () => {
      relay.deliver({ notificationId: "pending", content: "Content for pending" })
      relay.refresh()
    })

    if (confirmed) {
      await waitFor(() => expect(screen.queryByText("Content for pending")).toBeNull())
      expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
      feed.rerender(<NotificationFeed userId="other-recipient" getRecipientSession={session} />)
      expect(await screen.findByText("Content for pending")).toBeDefined()
    } else {
      expect(screen.getAllByText("Content for pending")).toHaveLength(1)
      expect(document.activeElement).toBe(dismiss)
      expect((await screen.findByRole("alert")).textContent).toContain("Please try again.")
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([-6, 11])("uses persisted time and ID across delayed arrivals and catch-up (%d hour skew)", async (skew) => {
  const timestamp = 1_700_000_000_000
  const snapshot = (...records: { id: string; timestamp: number }[]) => Response.json({
    success: true,
    notifications: records.map(({ id, timestamp }) => ({ _id: id, content: id, _creationTime: timestamp })),
  })
  const initial = { id: "new", timestamp: timestamp + 1 }
  const tiedFirst = { id: "tie-z", timestamp }
  const tiedSecond = { id: "tie-a", timestamp }
  const older = { id: "older", timestamp: timestamp - 0.25 }
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(snapshot(initial))
    .mockResolvedValueOnce(snapshot(tiedSecond, older, initial, tiedFirst))
  vi.stubGlobal("fetch", fetchHistory)
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(Date.now() + skew * 60 * 60 * 1_000)

  try {
    render(<NotificationFeed userId="ordered-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const list = await screen.findByRole("list", { name: "Notifications" })
    const ids = () => within(list).getAllByRole("listitem").map((row) => row.getAttribute("data-sendify-row"))

    await act(async () => {
      for (const { id, timestamp } of [tiedSecond, older, tiedFirst]) {
        const item = parseLiveNotification({ notificationId: id, content: id, timestamp })
        if (!item) throw new Error("Expected a valid live record")
        relay.deliver(item)
      }
    })

    expect(ids()).toEqual(["new", "tie-z", "tie-a", "older"])
    await act(async () => { relay.refresh() })
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    expect(ids()).toEqual(["new", "tie-z", "tie-a", "older"])
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
