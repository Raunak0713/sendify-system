import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const socketHandlers = vi.hoisted(() => ({}) as Record<string, (...args: unknown[]) => void>)

vi.mock("socket.io-client", () => ({
  io: vi.fn((_url: string, options: { auth: (callback: (data: unknown) => void) => void }) => ({
    connect: vi.fn(() => options.auth(() => {})),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => { socketHandlers[event] = cb }),
    disconnect: vi.fn(),
    active: false,
  })),
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

afterEach(() => {
  Object.keys(socketHandlers).forEach((key) => delete socketHandlers[key])
  vi.unstubAllGlobals()
})

it("keeps valid history records and drops malformed ones, including invalid timestamps", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({
    success: true,
    notifications: [
      { _id: "valid", content: "Valid row", buttonText: "View", buttonUrl: "https://example.test/item", _creationTime: 1_700_000_000_000 },
      { _id: "bad-timestamp", content: "Kept without timestamp", _creationTime: 1e30 },
      { _id: "bad-timestamp-type", content: "Kept with string timestamp", _creationTime: "not-a-date" },
      { _id: "empty-content", content: "" },
      { _id: "oversized-content", content: "x".repeat(281) },
      { _id: "field-shape-v2", content: { body: "unsupported revision" } },
      { _id: 42, content: "Numeric id" },
      null,
      "string row",
      { content: "Missing id" },
    ],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const list = await screen.findByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent)).toEqual([
    "Valid row",
    "Kept without timestamp",
    "Kept with string timestamp",
  ])
})

it("treats an unsupported history envelope as invalid history", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({
    success: "true",
    notifications: [{ _id: "row", content: "Row content" }],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("Failed to load notifications")).toBeDefined()
  expect(screen.queryByText("Row content")).toBeNull()
})

it("bounds an oversized history page", async () => {
  const notifications = Array.from({ length: 230 }, (_value, index) => ({
    _id: `row-${index}`,
    content: `Row ${index}`,
  }))
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({ success: true, notifications }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const list = await screen.findByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem")).toHaveLength(200)
  expect(screen.queryByText("Row 200")).toBeNull()
})

it("drops malformed relay payloads and keeps valid live arrivals", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({ success: true, notifications: [] }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("No notifications yet")).toBeDefined()
  await act(async () => { await Promise.resolve() })

  await act(async () => { socketHandlers["new-notification"]?.({ notificationId: "live", content: "Live row", timestamp: "bad" }) })
  expect(await screen.findByText("Live row")).toBeDefined()

  await act(async () => {
    socketHandlers["new-notification"]?.({ notificationId: "oversized", content: "x".repeat(281) })
    socketHandlers["new-notification"]?.({ notificationId: "no-content" })
    socketHandlers["new-notification"]?.("not-an-object")
    socketHandlers["new-notification"]?.({ notificationId: "x".repeat(129), content: "Too long id" })
  })
  const list = screen.getByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent)).toEqual(["Live row"])
})
