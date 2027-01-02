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
    notifications: ids.map((_id, index) => ({
      _id, content: `Content for ${_id}`, _creationTime: 1_700_000_000_000 - index,
    })),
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

    const dismissSecond = screen.getAllByRole("button", { name: /^Dismiss notification: / })[1]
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
    const remaining = screen.getAllByRole("button", { name: /^Dismiss notification: / })
    expect(remaining).toHaveLength(2)
    expect(document.activeElement).toBe(remaining[1])
    expect(remaining[1].closest("li")?.textContent).toContain("Content for third")
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  { result: "HTTP failure", fail: () => new Response(null, { status: 503 }) },
  { result: "API rejection", fail: () => Response.json({ success: false }) },
  { result: "malformed acknowledgment", fail: () => Response.json({ success: "true" }) },
  { result: "transport failure", fail: () => { throw new Error("Network error") } },
])("keeps other rows and allows a durable retry after a dismissal $result", async ({ fail }) => {
  const storedIds = new Set(["first", "second"])
  let dismissalAttempts = 0
  const fetchFixture = vi.fn<typeof fetch>(async (input, options) => {
    const path = new URL(String(input)).pathname
    if (path === "/api/v1/get-notifications") return history(...Array.from(storedIds))
    if (path !== "/api/v1/delete-notifications") throw new Error(`Unexpected fixture path ${path}`)
    if (++dismissalAttempts === 1) return fail()
    const { notificationId } = JSON.parse(String(options?.body))
    storedIds.delete(notificationId)
    return Response.json({ success: true })
  })
  vi.stubGlobal("fetch", fetchFixture)

  try {
    const openFeed = async () => {
      const view = render(<NotificationFeed userId="dismiss-fixture" getRecipientSession={session} />)
      fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
      await screen.findByText("Content for second")
      return view
    }

    const view = await openFeed()

    const dismissFirst = screen.getAllByRole("button", { name: /^Dismiss notification: / })[0]
    dismissFirst.focus()
    fireEvent.click(dismissFirst)

    expect((await screen.findByRole("alert")).textContent).toContain("Unable to dismiss the notification")
    expect(screen.getByText("Content for first")).toBeDefined()
    expect(screen.getByText("Content for second")).toBeDefined()
    expect(dismissFirst.getAttribute("aria-busy")).toBe("false")
    expect(document.activeElement).toBe(dismissFirst)
    expect(dismissalAttempts).toBe(1)

    fireEvent.click(dismissFirst)
    await waitFor(() => expect(screen.queryByText("Content for first")).toBeNull())
    expect(screen.queryByRole("alert")).toBeNull()
    expect(dismissalAttempts).toBe(2)
    expect(fetchFixture).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/api\/v1\/delete-notifications$/),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ notificationId: "first" }),
        headers: { Authorization: `Bearer ${"A".repeat(43)}`, "Content-Type": "application/json" },
      }),
    )

    view.unmount()
    await openFeed()
    expect(fetchFixture).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/api\/v1\/get-notifications$/),
      expect.objectContaining({ method: "POST" }),
    )
    expect(screen.queryByText("Content for first")).toBeNull()
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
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

    fireEvent.click(screen.getByRole("button", { name: /^Dismiss notification: / }))
    await waitFor(() => expect(screen.queryByText("Content for only")).toBeNull())

    const heading = within(screen.getByRole("dialog")).getByRole("heading", { name: "Notifications" })
    expect(heading.getAttribute("tabindex")).toBe("-1")
    expect(document.activeElement).toBe(heading)
  } finally {
    vi.unstubAllGlobals()
  }
})
