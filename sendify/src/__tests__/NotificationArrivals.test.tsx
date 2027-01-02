import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import type { LiveStatus } from "../hooks/useNotificationSocket"
import type { NotificationPayload } from "../types"

const socket = vi.hoisted(() => ({
  receive: (_payload: unknown, _expiresAt: number) => {},
  status: (_status: LiveStatus) => {},
}))
vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: (options: {
    onNewNotification: (payload: NotificationPayload, expiresAt: number) => void
    onStatusChange: (status: LiveStatus) => void
  }) => {
    socket.receive = options.onNewNotification as typeof socket.receive
    socket.status = options.onStatusChange
    return () => {}
  },
}))

const session = async () => ({ recipientSession: "A".repeat(43), expiresAt: Date.now() + 60_000 })

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    success: true,
    notifications: [{ _id: "history", content: "From history", _creationTime: Date.now() - 5 * 60_000 }],
  })))
})
afterEach(() => vi.unstubAllGlobals())

async function openFeed() {
  render(<NotificationFeed userId="arrivals" getRecipientSession={session} />)
  const bell = screen.getByRole("button", { name: /^notifications/i })
  await waitFor(() => expect(bell.getAttribute("aria-label")).toContain("1 notification"))
  return bell
}
const row = (text: string) => screen.getByText(text).closest("li")!

it("marks live arrivals as new until the panel is closed, and never marks history", async () => {
  const bell = await openFeed()
  act(() => socket.receive({ notificationId: "live", content: "Live one" }, Date.now() + 60_000))
  fireEvent.click(bell)

  expect(within(row("Live one")).getByText("New")).toBeDefined()
  expect(within(row("From history")).queryByText("New")).toBeNull()

  // A relay can repeat a notification. It isn't new again.
  fireEvent.click(bell)
  act(() => socket.receive({ notificationId: "live", content: "Live one" }, Date.now() + 60_000))
  fireEvent.click(bell)
  expect(within(row("Live one")).queryByText("New")).toBeNull()
})

it("shows a connection notice only while live updates are interrupted", async () => {
  const bell = await openFeed()
  fireEvent.click(bell)
  const notice = (text: string) => within(screen.getByRole("dialog")).getByText(text).parentElement!

  act(() => socket.status("live"))
  expect(notice("Live updates on").style.clipPath).toBe("inset(50%)")
  act(() => socket.status("offline"))
  expect(notice("Live updates temporarily offline").style.clipPath).toBe("")
  expect(screen.getByRole("button", { name: "Reconnect live updates" })).toBeDefined()
})

it("opens as a sheet along the bottom edge of a narrow page", async () => {
  const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(375)
  const visible = vi.spyOn(window, "innerWidth", "get").mockReturnValue(375)
  const bell = await openFeed()
  fireEvent.click(bell)
  const { style } = screen.getByRole("dialog")
  expect([style.left, style.width]).toEqual(["0px", "375px"])
  expect(parseFloat(style.top) + parseFloat(style.height)).toBe(window.innerHeight)
  width.mockRestore()
  visible.mockRestore()
})
