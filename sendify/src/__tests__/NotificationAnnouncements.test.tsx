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
  return {
    ok: true,
    json: async () => ({
      success: true,
      notifications: ids.map((_id) => ({ _id, content: `Content for ${_id}` })),
    }),
  }
}

function deliver(...ids: string[]) {
  act(() => {
    for (const notificationId of ids) {
      relay.deliver({ notificationId, content: `Content for ${notificationId}` })
    }
  })
}

it("keeps history quiet and announces new relay arrivals once in a persistent status", async () => {
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(history("historical"))
    .mockResolvedValueOnce(history("arrival", "later", "burst-a", "burst-b", "reconciled", "historical"))
    .mockResolvedValueOnce(history("new identity"))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    const { rerender } = render(<NotificationFeed userId="first" getRecipientSession={session} />)
    const bell = screen.getByRole("button", { name: /notifications/i })
    const status = screen.getByRole("status", { name: "Incoming notifications" })
    expect(status.textContent).toBe("")

    fireEvent.click(bell)
    const list = await screen.findByRole("list", { name: "Notifications" })
    expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Content for historical"])
    expect(list.closest("[aria-live]")).toBeNull()
    expect(status.textContent).toBe("")

    fireEvent.click(bell)
    bell.focus()
    deliver("historical", "arrival", "arrival")
    await waitFor(() => expect(status.textContent).toBe("New notification"))
    expect(document.activeElement).toBe(bell)
    const single = status.firstElementChild

    deliver("later")
    await waitFor(() => expect(status.firstElementChild).not.toBe(single))
    expect(status.textContent).toBe("New notification")

    deliver("burst-a", "burst-b", "burst-b")
    await waitFor(() => expect(status.textContent).toBe("2 new notifications"))
    const burst = status.firstElementChild

    await act(async () => { relay.refresh() })
    fireEvent.click(bell)
    expect(await screen.findByText("Content for reconciled")).toBeTruthy()
    expect(screen.getByRole("status", { name: "Incoming notifications" })).toBe(status)
    expect(status.firstElementChild).toBe(burst)

    deliver("pending arrival")
    rerender(<NotificationFeed userId="second" getRecipientSession={session} />)
    expect(await screen.findByText("Content for new identity")).toBeTruthy()
    expect(screen.getByRole("status", { name: "Incoming notifications" })).toBe(status)
    expect(status.textContent).toBe("")
  } finally {
    vi.unstubAllGlobals()
  }
})
