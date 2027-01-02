import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const relay = vi.hoisted(() => ({ connections: 0, disconnect: vi.fn(), sent: [] as unknown[] }))
vi.mock("socket.io-client", () => ({
  io: (url: string, options: { auth: (callback: (data: unknown) => void) => void }) => ({
    connect: () => {
      relay.connections++
      options.auth((data) => relay.sent.push({ url, data }))
    },
    on: () => {},
    removeAllListeners: () => {},
    disconnect: relay.disconnect,
  }),
}))

// These checks back the "Destinations and data" section of the README.
it("sends only the documented data on mount, dismissal, and sign-out", async () => {
  const session = { recipientSession: "A".repeat(43), expiresAt: Date.now() + 60_000 }
  const getRecipientSession = vi.fn(async () => session)
  const request = vi.fn(async (url: string, _init: RequestInit) => Response.json(url.endsWith("/delete-notifications")
    ? { success: true }
    : { success: true, notifications: [{ _id: "notification-1", content: "You have a new message" }, { _id: "notification-2", content: "Your export is ready" }] }))
  vi.stubGlobal("fetch", request)
  const store = vi.spyOn(Storage.prototype, "setItem")

  const props = { userId: "acct_7k2m9x", projectId: "project_fixture", baseUrl: "https://api.example.test", socketUrl: "https://relay.example.test" }
  const feed = render(<NotificationFeed {...props} enabled={false} getRecipientSession={getRecipientSession} />)
  expect([getRecipientSession.mock.calls.length, request.mock.calls.length, relay.connections]).toEqual([0, 0, 0])

  // Mounting an enabled feed loads history and connects while the panel is closed.
  feed.rerender(<NotificationFeed {...props} getRecipientSession={getRecipientSession} />)
  const bell = await screen.findByRole("button", { name: "Notifications (2 notifications)" })
  expect(bell.getAttribute("aria-expanded")).toBe("false")
  expect(getRecipientSession).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(relay.sent).toEqual([
    { url: "https://relay.example.test", data: { recipientSession: session.recipientSession } },
  ]))

  fireEvent.click(bell)
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Dismiss notification: You have a new message" }))
  await screen.findByRole("button", { name: "Notifications (1 notification)" })
  const authorization = `Bearer ${session.recipientSession}`
  expect(request.mock.calls.map(([url, { headers, body }]) => ({ url, headers, body }))).toEqual([
    { url: "https://api.example.test/api/v1/get-notifications", headers: { Authorization: authorization }, body: undefined },
    {
      url: "https://api.example.test/api/v1/delete-notifications",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: "notification-1" }),
    },
  ])

  // Signing out clears the page and contacts nobody.
  feed.rerender(<NotificationFeed {...props} />)
  expect(screen.queryByText("Your export is ready")).toBeNull()
  expect(screen.getByRole("button", { name: "Notifications (0 notifications)" })).toBeDefined()
  expect(relay.disconnect).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledTimes(2)
  expect(store).not.toHaveBeenCalled()
})
