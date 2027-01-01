import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react"
import { NotificationFeed } from "../NotificationFeed"

// Must use vi.hoisted so it's defined before the vi.mock factory runs
const socketHandlers = vi.hoisted(() => {
  const handlers: Record<string, (...args: any[]) => void> = {}
  return handlers
})

vi.mock("socket.io-client", () => ({
  io: vi.fn((_url: string, options: { auth: (callback: () => void) => void }) => ({
    connect: vi.fn(() => options.auth(() => {})),
    on: vi.fn((event: string, cb: (...args: any[]) => void) => {
      socketHandlers[event] = cb
    }),
    removeAllListeners: vi.fn(),
    disconnect: vi.fn(),
  })),
}))

function triggerSocket(event: string, ...args: any[]) {
  socketHandlers[event]?.(...args)
}

const mockFetch = vi.fn()
const recipientToken = "A".repeat(43)
const getRecipientSession = async () => ({
  recipientSession: recipientToken,
  expiresAt: Date.now() + 60_000,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockReset()
  vi.stubGlobal("fetch", mockFetch)
  // Clear socket handlers
  Object.keys(socketHandlers).forEach((key) => delete socketHandlers[key])
})

describe("NotificationFeed", () => {
  it("renders bell icon with accessible role", () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    const bell = screen.getByRole("button", { name: /notifications/i })
    expect(bell).toBeDefined()
    expect(bell).toBeInstanceOf(HTMLButtonElement)
    expect(bell.getAttribute("type")).toBe("button")
    expect(bell.getAttribute("aria-expanded")).toBe("false")
  })

  it("exposes independent expansion and stable panel relationships in a host form", () => {
    const submit = vi.fn((event) => event.preventDefault())
    render(
      <form onSubmit={submit}>
        <NotificationFeed userId="first-user" />
        <NotificationFeed userId="second-user" />
      </form>,
    )

    const [first, second] = screen.getAllByRole("button", { name: "Notifications (0 notifications)" })
    const firstPanelId = first.getAttribute("aria-controls")
    const secondPanelId = second.getAttribute("aria-controls")
    expect(firstPanelId).toBeTruthy()
    expect(secondPanelId).toBeTruthy()
    expect(firstPanelId).not.toBe(secondPanelId)

    fireEvent.click(first)
    expect(first.getAttribute("aria-expanded")).toBe("true")
    expect(second.getAttribute("aria-expanded")).toBe("false")
    expect(screen.getByRole("dialog").id).toBe(firstPanelId)

    fireEvent.click(second)
    expect(screen.getAllByRole("dialog").map(({ id }) => id)).toEqual([firstPanelId, secondPanelId])

    fireEvent.click(first)
    expect(first.getAttribute("aria-expanded")).toBe("false")
    expect(screen.getByRole("dialog").id).toBe(secondPanelId)
    expect(document.getElementById(firstPanelId!)?.getAttribute("aria-hidden")).toBe("true")
    expect(submit).not.toHaveBeenCalled()
  })

  it("toggles card open and shows empty state", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    // Card should not be visible initially
    expect(screen.queryByText("Notifications")).toBeNull()

    // Click to open
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for empty state
    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })

    // Click bell again to close
    fireEvent.click(bell)
    await waitFor(() => {
      expect(screen.queryByText("No notifications yet")).toBeNull()
    })
  })

  it.each([
    { result: "success", visible: "No notifications yet", announcement: "" },
    { result: "failure", visible: "Failed to load notifications", announcement: "Unable to load notifications. Please try again." },
  ])("announces a delayed first load before $result", async ({ result, visible, announcement }) => {
    let completeRequest: (response: Response) => void = () => {}
    mockFetch.mockReturnValueOnce(new Promise<Response>((resolve) => {
      completeRequest = resolve
    }))

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const closedStatuses = screen.getAllByRole("status")
    expect(closedStatuses.every((status) => !status.textContent)).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    const dialog = screen.getByRole("dialog", { name: "Notifications" })
    const loadingLabel = within(dialog).getByText("Loading notifications…")
    const busyContent = loadingLabel.closest("[aria-busy]")
    expect(busyContent?.getAttribute("aria-busy")).toBe("true")
    expect(loadingLabel.closest('[aria-hidden="true"]')).toBeTruthy()

    const announcements = screen.getAllByRole("status").filter((status) => status.textContent)
    expect(announcements.map((status) => status.textContent)).toEqual(["Loading notifications…"])
    const [loadingStatus] = announcements
    expect(closedStatuses).toContain(loadingStatus)

    await act(async () => {
      completeRequest(result === "success"
        ? Response.json({ success: true, notifications: [] })
        : new Response(null, { status: 500 }))
    })

    expect(within(dialog).getByText(visible)).toBeDefined()
    expect(busyContent?.getAttribute("aria-busy")).toBe("false")
    expect(screen.getAllByRole("status")).toContain(loadingStatus)
    expect(loadingStatus.textContent).toBe(announcement)
    expect(within(dialog).queryByText("Loading notifications…")).toBeNull()
  })

  it("shows error state on fetch failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"))

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("Failed to load notifications")).toBeDefined()
    })
  })

  it("shows error details on fetch failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"))

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(within(screen.getByRole("dialog")).getByText("Unable to load notifications. Please try again.")).toBeDefined()
    })
  })

  it("retries fetch when retry button is clicked", async () => {
    // First call fails, second succeeds
    mockFetch.mockRejectedValueOnce(new Error("Network error"))
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for error state
    await waitFor(() => {
      expect(screen.getByText("Failed to load notifications")).toBeDefined()
    })

    // Click retry
    const retryButton = screen.getByRole("button", { name: /retry loading/i })
    fireEvent.click(retryButton)

    // Should transition to empty state
    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })
  })

  it("renders notification list from API response", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [
          {
            _id: "notif-1",
            content: "Test notification",
            _creationTime: "2025-01-01T00:00:00.000Z",
          },
          {
            _id: "notif-2",
            content: "Second notification",
            buttonText: "View",
            buttonUrl: "https://example.com",
            _creationTime: "2025-01-02T00:00:00.000Z",
          },
        ],
      }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("Test notification")).toBeDefined()
    })
    expect(screen.getByText("Second notification")).toBeDefined()
    expect(screen.getByText("View")).toBeDefined()
  })

  it.each([
    { count: 0, label: "Notifications (0 notifications)", badge: "" },
    { count: 1, label: "Notifications (1 notification)", badge: "1" },
    { count: 9, label: "Notifications (9 notifications)", badge: "9" },
    { count: 10, label: "Notifications (10 notifications)", badge: "9+" },
    { count: 99, label: "Notifications (99 notifications)", badge: "9+" },
  ])("announces the complete count of $count notifications", async ({ count, label, badge }) => {
    const notifications = Array.from({ length: count }, (_, index) => ({
      _id: `n${index}`,
      content: `Notification ${index}`,
    }))
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    const bell = await screen.findByRole("button", { name: label })
    expect(bell.textContent).toBe(badge)
  })

  it("dismisses a notification after the authorized API confirms it", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [
          {
            _id: "notif-1",
            content: "Will be deleted",
            _creationTime: "2025-01-01T00:00:00.000Z",
          },
          {
            _id: "notif-2",
            content: "Will remain",
            _creationTime: "2025-01-02T00:00:00.000Z",
          },
        ],
      }),
    })

    // Mock the delete API call
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for notifications to render
    await waitFor(() => {
      expect(screen.getByText("Will be deleted")).toBeDefined()
    })

    const row = screen.getByText("Will be deleted").closest("li")!
    fireEvent.click(within(row).getByRole("button", { name: /dismiss notification/i }))

    // Wait for confirmed dismissal.
    await waitFor(() => {
      expect(screen.queryByText("Will be deleted")).toBeNull()
    })
    expect(screen.getByText("Will remain")).toBeDefined()
    expect(mockFetch).toHaveBeenNthCalledWith(1, expect.stringContaining("/get-notifications"), expect.objectContaining({
      credentials: "omit",
      headers: { Authorization: `Bearer ${recipientToken}` },
      body: undefined,
    }))
    expect(mockFetch).toHaveBeenNthCalledWith(2, expect.stringContaining("/delete-notifications"), expect.objectContaining({
      credentials: "omit",
      headers: { Authorization: `Bearer ${recipientToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: "notif-1" }),
    }))
  })

  it("shows empty state when API returns no notifications", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })
  })

  it("renders FeedFooter", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText(/powered with/i)).toBeDefined()
    })
  })

  it("adds notification from socket event", async () => {
    // Initial fetch returns empty
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    // Open card
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for empty state
    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })

    // Simulate a new socket notification
    act(() => triggerSocket("new-notification", {
      notificationId: "live-1",
      content: "Live notification!",
      buttonText: "Go",
      buttonUrl: "https://example.com",
      timestamp: new Date().toISOString(),
    }))

    // Should appear in the list
    await waitFor(() => {
      expect(screen.getByText("Live notification!")).toBeDefined()
    })
    expect(screen.getByText("Go")).toBeDefined()
  })

  it("ignores socket notification without notificationId", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })

    // Send invalid notification
    triggerSocket("new-notification", { content: "No ID" })

    // Should still show empty state
    expect(screen.getByText("No notifications yet")).toBeDefined()
  })

  it("refetches on socket connect", async () => {
    // First call: initial fetch
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)

    // Set up refetch mock BEFORE triggering connect
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [
          { _id: "n1", content: "After reconnect", _creationTime: "2025-01-01T00:00:00.000Z" },
        ],
      }),
    })

    // Allow the initial history request to start before simulating the connection.
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
    act(() => triggerSocket("connect"))

    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("After reconnect")).toBeDefined()
    })
  })

  it("disables the feed when a recipient session is missing or already expired", async () => {
    const view = render(<NotificationFeed userId="test-user" />)
    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    expect(await within(screen.getByRole("dialog")).findByText("Your notification session is unavailable or expired.")).toBeDefined()

    const expiredSession = vi.fn(async () => ({ recipientSession: recipientToken, expiresAt: Date.now() - 1 }))
    view.rerender(<NotificationFeed userId="test-user" getRecipientSession={expiredSession} />)
    await waitFor(() => expect(expiredSession).toHaveBeenCalledTimes(1))
    expect(await within(screen.getByRole("dialog")).findByText("Your notification session is unavailable or expired.")).toBeDefined()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("hides private history and stops displaying live events after a definitive unauthorized response", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [{ _id: "private-1", content: "Private notification" }],
      }),
    })
    const provideSession = vi.fn(getRecipientSession)
    render(<NotificationFeed userId="test-user" getRecipientSession={provideSession} />)
    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    expect(await screen.findByText("Private notification")).toBeDefined()
    const oldSocketListener = socketHandlers["new-notification"]

    mockFetch.mockResolvedValue({ status: 401, ok: false })
    act(() => triggerSocket("connect"))

    expect(await within(screen.getByRole("dialog")).findByText("Your notification session is unavailable or expired.")).toBeDefined()
    expect(provideSession).toHaveBeenCalledTimes(2)
    expect(mockFetch).toHaveBeenCalledTimes(3)
    act(() => oldSocketListener({ notificationId: "late-1", content: "Late private delivery" }))
    expect(screen.queryByText("Private notification")).toBeNull()
    expect(screen.queryByText("Late private delivery")).toBeNull()
    expect(screen.queryByRole("button", { name: /1 unread/i })).toBeNull()
  })

  it("ignores a previous project response even when the projects share a user ID", async () => {
    let resolveFirst!: (response: unknown) => void
    mockFetch.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [{ _id: "project-2-row", content: "Current project" }],
      }),
    })

    const view = render(<NotificationFeed userId="shared-user" projectId="first" getRecipientSession={getRecipientSession} />)
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
    view.rerender(<NotificationFeed userId="shared-user" projectId="second" getRecipientSession={getRecipientSession} />)
    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    expect(await screen.findByText("Current project")).toBeDefined()

    await act(async () => resolveFirst({
      ok: true,
      json: async () => ({ success: true, notifications: [{ _id: "old-row", content: "Old project" }] }),
    }))
    expect(screen.queryByText("Old project")).toBeNull()
    expect(screen.getByText("Current project")).toBeDefined()
  })

  it("replaces private history when the recipient changes while a refresh is pending", async () => {
    const nextToken = "B".repeat(43)
    const getNextSession = async () => ({
      recipientSession: nextToken,
      expiresAt: Date.now() + 60_000,
    })
    let finishPreviousRefresh!: (response: Response) => void
    const pendingRefresh = new Promise<Response>((resolve) => { finishPreviousRefresh = resolve })
    let finishNextHistory!: (response: Response) => void
    const pendingHistory = new Promise<Response>((resolve) => { finishNextHistory = resolve })
    mockFetch
      .mockResolvedValueOnce(Response.json({
        success: true,
        notifications: [{ _id: "first-row", content: "Previous recipient history" }],
      }))
      .mockReturnValueOnce(pendingRefresh)
      .mockReturnValueOnce(pendingHistory)
      .mockResolvedValueOnce(Response.json({ success: true }))

    const view = render(<NotificationFeed userId="first-recipient" getRecipientSession={getRecipientSession} />)
    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    expect(await screen.findByText("Previous recipient history")).toBeDefined()
    expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()

    const previousSocketListener = socketHandlers["new-notification"]
    act(() => triggerSocket("connect"))
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
    const previousRefresh = mockFetch.mock.calls[1][1]
    expect(previousRefresh.headers.Authorization).toBe(`Bearer ${recipientToken}`)
    expect(previousRefresh.signal.aborted).toBe(false)

    view.rerender(<NotificationFeed userId="second-recipient" getRecipientSession={getNextSession} />)
    expect(screen.queryByText("Previous recipient history")).toBeNull()
    expect(screen.getByRole("button", { name: "Notifications (0 notifications)" })).toBeDefined()
    expect(previousRefresh.signal.aborted).toBe(true)
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3))
    expect(mockFetch.mock.calls[2][1].headers.Authorization).toBe(`Bearer ${nextToken}`)

    await act(async () => finishNextHistory(Response.json({
      success: true,
      notifications: [{ _id: "second-row", content: "Current recipient history" }],
    })))
    expect(screen.getByText("Current recipient history")).toBeDefined()

    await act(async () => finishPreviousRefresh(Response.json({
      success: true,
      notifications: [{ _id: "late-row", content: "Previous recipient refresh" }],
    })))
    act(() => previousSocketListener({ notificationId: "old-live", content: "Previous recipient live event" }))
    expect(screen.queryByText("Previous recipient refresh")).toBeNull()
    expect(screen.queryByText("Previous recipient live event")).toBeNull()
    expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()

    act(() => triggerSocket("new-notification", { notificationId: "new-live", content: "Current recipient live event", timestamp: 1_700_000_000_000 }))
    expect(screen.getByText("Current recipient live event")).toBeDefined()
    expect(screen.getByRole("button", { name: "Notifications (2 notifications)" })).toBeDefined()

    fireEvent.click(screen.getAllByRole("button", { name: /dismiss notification/i })[0])
    await waitFor(() => expect(screen.queryByText("Current recipient live event")).toBeNull())
    expect(screen.getByText("Current recipient history")).toBeDefined()
    expect(mockFetch).toHaveBeenNthCalledWith(4, expect.stringContaining("/delete-notifications"), expect.objectContaining({
      headers: { Authorization: `Bearer ${nextToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: "new-live" }),
    }))
  })

  it("keeps the row and shows feedback when dismissal fails", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [{ _id: "keep", content: "Keep this notification" }],
      }),
    })
    mockFetch.mockResolvedValueOnce({ status: 500, ok: false })
    render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
    fireEvent.click(screen.getByRole("button", { name: /notifications/i }))
    fireEvent.click(await screen.findByRole("button", { name: /dismiss notification/i }))

    expect((await screen.findByRole("alert")).textContent).toContain("Unable to dismiss")
    expect(screen.getByText("Keep this notification")).toBeDefined()
  })
})

it("loads older pages on demand and retains displayed notifications on page failure", async () => {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      success: true,
      notifications: [{ _id: "latest", content: "Latest notification" }],
      nextCursor: "member:part/one",
    }),
  }).mockRejectedValueOnce(new Error("Temporary history failure"))
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [
          { _id: "latest", content: "Duplicate page row" },
          { _id: "older", content: "Older notification" },
        ],
      }),
    })

  render(<NotificationFeed userId="test-user" getRecipientSession={getRecipientSession} />)
  fireEvent.click(screen.getByRole("button", { name: /notifications/i }))

  expect(await screen.findByText("Latest notification")).toBeDefined()
  expect(mockFetch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "Load older notifications" }))
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to load older notifications")
  expect(screen.getByText("Latest notification")).toBeDefined()

  fireEvent.click(screen.getByRole("button", { name: "Load older notifications" }))
  expect(await screen.findByText("Older notification")).toBeDefined()
  expect(screen.queryByText("Duplicate page row")).toBeNull()
  expect(screen.queryByRole("button", { name: "Load older notifications" })).toBeNull()
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.stringContaining("/get-notifications?cursor=member%3Apart%2Fone"),
    expect.objectContaining({
      headers: { Authorization: `Bearer ${recipientToken}` },
      method: "POST",
      credentials: "omit",
    }),
  )
})
