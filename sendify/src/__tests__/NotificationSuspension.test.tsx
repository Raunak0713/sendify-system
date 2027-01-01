import { act, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const relay = vi.hoisted(() => ({ connects: 0, listeners: [] as string[][] }))

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => {
    const events: string[] = []
    relay.connects += 1
    relay.listeners.push(events)
    return {
      connect: vi.fn(() => {}),
      on: vi.fn((event: string) => { events.push(event) }),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(),
      active: false,
    }
  }),
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

afterEach(() => {
  relay.connects = 0
  relay.listeners = []
  vi.unstubAllGlobals()
})

it("makes no history or relay request while suspended, then starts traffic once", async () => {
  const fetchHistory = vi.fn().mockResolvedValue(Response.json({
    success: true,
    notifications: [{ _id: "row", content: "Row content" }],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="suspended-fixture" getRecipientSession={session} enabled={false} />)
  await act(async () => { await Promise.resolve() })
  expect(fetchHistory).not.toHaveBeenCalled()
  expect(relay.connects).toBe(0)
  expect(screen.queryByRole("alert")).toBeNull()

  view.rerender(<NotificationFeed userId="suspended-fixture" getRecipientSession={session} enabled />)
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))
  expect(relay.connects).toBe(1)
  expect(relay.listeners[0]).toEqual(["new-notification", "connect", "connect_error", "recipient-session-expired", "disconnect"])

  view.rerender(<NotificationFeed userId="suspended-fixture" getRecipientSession={session} enabled />)
  await act(async () => { await Promise.resolve() })
  expect(fetchHistory).toHaveBeenCalledTimes(1)
  expect(relay.connects).toBe(1)
})
