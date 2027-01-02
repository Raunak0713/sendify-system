import { Profiler } from "react"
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
    const dismissSecond = screen.getAllByRole("button", { name: /^Dismiss notification: / })[1]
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
    const dismiss = screen.getByRole("button", { name: /^Dismiss notification: / })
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
        within(row).getByRole("button", { name: /^Dismiss notification: / }).getAttribute("data-sendify-dismiss"),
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
    fireEvent.click(within(rowToDismiss).getByRole("button", { name: /^Dismiss notification: / }))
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
    const dismiss = within(row).getByRole("button", { name: /^Dismiss notification: / })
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

it("keeps loaded older history and its original continuation after overlapping catch-up", async () => {
  const previousCursor = "member:" + "+".repeat(700)
  const replies = [
    { notifications: ["removed", "first"], nextCursor: "member:older" },
    { notifications: ["third", "fourth"], nextCursor: previousCursor },
    { notifications: ["new", "first"], nextCursor: "member:covered" },
    { notifications: ["fifth"] },
  ]
  const fetchHistory = vi.fn(async (_input: RequestInfo | URL) => {
    const page = replies.shift()
    if (!page) throw new Error("Unexpected read")
    return Response.json({
      success: true,
      nextCursor: page.nextCursor,
      notifications: page.notifications.map((_id) => ({ _id, content: _id })),
    })
  })
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="incremental-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    fireEvent.click(await screen.findByRole("button", { name: "Load older notifications" }))
    expect(await screen.findByText("fourth")).toBeDefined()

    await act(async () => { relay.refresh() })
    expect(await screen.findByText("new")).toBeDefined()
    expect(screen.getByText("fourth")).toBeDefined()
    await waitFor(() => expect(screen.queryByText("removed")).toBeNull())

    fireEvent.click(screen.getByRole("button", { name: "Load older notifications" }))
    expect(await screen.findByText("fifth")).toBeDefined()
    expect(new URL(fetchHistory.mock.lastCall![0] as string).searchParams.get("cursor")).toBe(previousCursor)
    expect(fetchHistory).toHaveBeenCalledTimes(4)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("retains a resumable contiguous window after a long or sparse reconnect gap", async () => {
  const replies = [
    { notifications: ["old-head"], nextCursor: "member:original" },
    { notifications: ["new-head"], nextCursor: "member:one" },
    { notifications: [], nextCursor: "member:two" },
    { notifications: ["newer-middle"], nextCursor: "member:three" },
    { notifications: ["older-middle"], nextCursor: "member:four" },
    { notifications: ["gap-end"] },
  ]
  const fetchHistory = vi.fn(async (_input: RequestInfo | URL) => {
    const page = replies.shift()
    if (!page) throw new Error("Unexpected read")
    return Response.json({
      success: true,
      nextCursor: page.nextCursor,
      notifications: page.notifications.map((_id) => ({ _id, content: _id })),
    })
  })
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="sparse-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("old-head")).toBeDefined()

    await act(async () => { relay.refresh() })
    expect(await screen.findByText("older-middle")).toBeDefined()
    expect(fetchHistory).toHaveBeenCalledTimes(5)
    await waitFor(() => expect(screen.queryByText("old-head")).toBeNull())

    fireEvent.click(screen.getByRole("button", { name: "Load older notifications" }))
    expect(await screen.findByText("gap-end")).toBeDefined()
    expect(new URL(String(fetchHistory.mock.lastCall![0])).searchParams.get("cursor")).toBe("member:four")
    expect(screen.queryByRole("button", { name: "Load older notifications" })).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})

it("profiles and bounds mounted rows while paginating a large history", async () => {
  const retained = 275
  const pageSize = 25
  const records = Array.from({ length: retained }, (_, index) => ({
    _id: `row-${index}`,
    content: `Historical record ${index}`,
    _creationTime: 1_700_000_000_000 - index,
  }))
  const renderCosts: number[] = []
  const fetchHistory = vi.fn(async (input: RequestInfo | URL) => {
    const cursor = new URL(String(input)).searchParams.get("cursor")
    const offset = cursor ? Number(cursor.slice(7)) : 0
    return Response.json({
      success: true,
      notifications: records.slice(offset, offset + pageSize),
      nextCursor: offset + pageSize < retained ? `member:${offset + pageSize}` : undefined,
    })
  })
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(
      <Profiler id="large-history" onRender={(_id, _phase, duration) => renderCosts.push(duration)}>
        <NotificationFeed userId="bounded-fixture" getRecipientSession={session} />
      </Profiler>,
    )
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const list = await screen.findByRole("list", { name: "Notifications" })
    // Role queries compute accessibility for every row, which takes seconds at this size.
    const ids = () => Array.from(list.children, (row) => row.getAttribute("data-sendify-row"))
    expect(ids()).toEqual(records.slice(0, pageSize).map(({ _id }) => _id))

    for (let loaded = pageSize; loaded < retained; loaded += pageSize) {
      fireEvent.click(screen.getByText("Load older notifications"))
      expect(await screen.findByText(`Historical record ${loaded + pageSize - 1}`)).toBeDefined()
      const end = loaded + pageSize
      await waitFor(() => expect(ids()).toEqual(records.slice(Math.max(0, end - 200), end).map(({ _id }) => _id)))
    }
    expect(fetchHistory).toHaveBeenCalledTimes(11)
    expect(screen.queryByText("Historical record 0")).toBeNull()
    expect(renderCosts.some((duration) => duration > 0)).toBe(true)
    if (process.env.SENDIFY_PROFILE_HISTORY === "1") {
      console.info({ mountedRows: ids().length, commits: renderCosts.length, maxRenderMs: Math.max(...renderCosts) })
    }

    fireEvent.click(screen.getByText("Back to newest notifications"))
    expect(await screen.findByText("Historical record 0")).toBeDefined()
    await waitFor(() => expect(ids()).toHaveLength(pageSize))
    expect(screen.queryByText("Back to newest notifications")).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})
