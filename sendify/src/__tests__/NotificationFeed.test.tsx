import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { NotificationFeed } from "../NotificationFeed"

// Must use vi.hoisted so it's defined before the vi.mock factory runs
const socketHandlers = vi.hoisted(() => {
  const handlers: Record<string, (...args: any[]) => void> = {}
  return handlers
})

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => ({
    emit: vi.fn(),
    on: vi.fn((event: string, cb: (...args: any[]) => void) => {
      socketHandlers[event] = cb
    }),
    disconnect: vi.fn(),
  })),
}))

function triggerSocket(event: string, ...args: any[]) {
  socketHandlers[event]?.(...args)
}

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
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

    render(<NotificationFeed userId="test-user" />)

    const bell = screen.getByRole("button", { name: /notifications/i })
    expect(bell).toBeDefined()
    expect(bell.getAttribute("tabindex")).toBe("0")
  })

  it("toggles card open and shows empty state", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" />)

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

  it("shows loading state while fetching", () => {
    // Don't resolve the fetch — keep it pending
    mockFetch.mockReturnValueOnce(new Promise(() => {}))

    render(<NotificationFeed userId="test-user" />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Card renders with skeleton bars (the spinner element)
    const dialog = screen.getByRole("dialog", { name: "Notifications" })
    expect(dialog).toBeDefined()
  })

  it("shows error state on fetch failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"))

    render(<NotificationFeed userId="test-user" />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("Failed to load notifications")).toBeDefined()
    })
  })

  it("shows error details on fetch failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"))

    render(<NotificationFeed userId="test-user" />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("Network error")).toBeDefined()
    })
  })

  it("retries fetch when retry button is clicked", async () => {
    // First call fails, second succeeds
    mockFetch.mockRejectedValueOnce(new Error("Network error"))
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" />)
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

    render(<NotificationFeed userId="test-user" />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("Test notification")).toBeDefined()
    })
    expect(screen.getByText("Second notification")).toBeDefined()
    expect(screen.getByText("View")).toBeDefined()
  })

  it("shows badge count when notifications exist", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        notifications: [
          { _id: "n1", content: "One", _creationTime: "2025-01-01T00:00:00.000Z" },
        ],
      }),
    })

    render(<NotificationFeed userId="test-user" />)

    await waitFor(() => {
      const bell = screen.getByRole("button", { name: /1 unread/i })
      expect(bell).toBeDefined()
    })
  })

  it("shows 9+ badge when more than 9 notifications", async () => {
    const notifications = Array.from({ length: 10 }, (_, i) => ({
      _id: `n${i}`,
      content: `Notification ${i}`,
      _creationTime: "2025-01-01T00:00:00.000Z",
    }))

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications }),
    })

    render(<NotificationFeed userId="test-user" />)

    await waitFor(() => {
      const bell = screen.getByRole("button", { name: /9\+ unread/i })
      expect(bell).toBeDefined()
    })
  })

  it("deletes a notification optimistically", async () => {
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

    render(<NotificationFeed userId="test-user" />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for notifications to render
    await waitFor(() => {
      expect(screen.getByText("Will be deleted")).toBeDefined()
    })

    // Find and click the first delete button
    const deleteButtons = screen.getAllByRole("button", { name: /delete notification/i })
    fireEvent.click(deleteButtons[0])

    // Should remove the notification immediately (optimistic)
    await waitFor(() => {
      expect(screen.queryByText("Will be deleted")).toBeNull()
    })
    expect(screen.getByText("Will remain")).toBeDefined()
  })

  it("shows empty state when API returns no notifications", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, notifications: [] }),
    })

    render(<NotificationFeed userId="test-user" />)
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

    render(<NotificationFeed userId="test-user" />)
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

    render(<NotificationFeed userId="test-user" />)

    // Open card
    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    // Wait for empty state
    await waitFor(() => {
      expect(screen.getByText("No notifications yet")).toBeDefined()
    })

    // Simulate a new socket notification
    triggerSocket("new-notification", {
      notificationId: "live-1",
      content: "Live notification!",
      buttonText: "Go",
      buttonUrl: "https://example.com",
      timestamp: new Date().toISOString(),
    })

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

    render(<NotificationFeed userId="test-user" />)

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

    render(<NotificationFeed userId="test-user" />)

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

    // Simulate socket connect event — triggers refetch
    triggerSocket("connect")

    const bell = screen.getByRole("button", { name: /notifications/i })
    fireEvent.click(bell)

    await waitFor(() => {
      expect(screen.getByText("After reconnect")).toBeDefined()
    })
  })
})
