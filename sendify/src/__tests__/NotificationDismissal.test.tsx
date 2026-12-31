import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import type { NotificationPayload } from "../types"

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: ({ onNewNotification, onReconnect }: {
    onNewNotification: (payload: NotificationPayload, expiresAt: number) => void
    onReconnect: () => void
  }) => {
    void onNewNotification
    void onReconnect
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

it("dismisses once per activation, marks the row busy, and focuses the neighbouring row", async () => {
  let finishDismissal!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("first", "second", "third"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishDismissal = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="dismiss-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Content for second")).toBeDefined()

    const dismissSecond = screen.getAllByRole("button", { name: "Dismiss notification" })[1]
    fireEvent.click(dismissSecond)
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    fireEvent.click(dismissSecond)
    await act(async () => { await Promise.resolve() })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
    expect(dismissSecond.getAttribute("aria-busy")).toBe("true")
    // The row is not removed until the recipient-scoped dismissal is confirmed.
    expect(screen.getByText("Content for second")).toBeDefined()

    await act(async () => finishDismissal(Response.json({ success: true })))
    await waitFor(() => expect(screen.queryByText("Content for second")).toBeNull())
    const remaining = screen.getAllByRole("button", { name: "Dismiss notification" })
    expect(remaining).toHaveLength(2)
    expect(document.activeElement).toBe(remaining[1])
    expect(remaining[1].closest("li")?.textContent).toContain("Content for third")
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  { result: "rejected by the API", dismissal: new Response(null, { status: 500 }) },
  { result: "offline", dismissal: new Error("Network error") },
])("keeps the row, reports the failure, and retains focus when dismissal fails ($result)", async ({ dismissal }) => {
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("first", "second"))
  if (dismissal instanceof Error) fetchHistory.mockRejectedValueOnce(dismissal)
  else fetchHistory.mockResolvedValueOnce(dismissal)
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="dismiss-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Content for second")).toBeDefined()

    const dismissFirst = screen.getAllByRole("button", { name: "Dismiss notification" })[0]
    dismissFirst.focus()
    fireEvent.click(dismissFirst)

    expect((await screen.findByRole("alert")).textContent).toContain("Unable to dismiss the notification")
    expect(screen.getByText("Content for first")).toBeDefined()
    expect(dismissFirst.getAttribute("aria-busy")).toBe("false")
    expect(document.activeElement).toBe(dismissFirst)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("moves focus to the panel heading when the last row is dismissed", async () => {
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("only"))
    .mockResolvedValueOnce(Response.json({ success: true }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(<NotificationFeed userId="dismiss-fixture" getRecipientSession={session} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Content for only")).toBeDefined()

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }))
    await waitFor(() => expect(screen.queryByText("Content for only")).toBeNull())

    const heading = within(screen.getByRole("dialog")).getByRole("heading", { name: "Notifications" })
    expect(heading.getAttribute("tabindex")).toBe("-1")
    expect(document.activeElement).toBe(heading)
  } finally {
    vi.unstubAllGlobals()
  }
})
