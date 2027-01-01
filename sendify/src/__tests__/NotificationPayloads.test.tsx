import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { parseHistoryPage } from "../payloads"

const socketHandlers = vi.hoisted(() => ({}) as Record<string, (...args: unknown[]) => void>)

vi.mock("socket.io-client", () => ({
  io: vi.fn((_url: string, options: { auth: (callback: (data: unknown) => void) => void }) => ({
    connect: vi.fn(() => options.auth(() => {})),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => { socketHandlers[event] = cb }),
    removeAllListeners: vi.fn(),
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
  vi.useRealTimers()
})

it("normalizes history dates and keeps valid rows with missing or unusable dates", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-31T12:00:00.000Z"))

  const page = {
    success: true,
    nextCursor: "fixture-next-page",
    notifications: [
      {
        _id: "valid",
        projectId: "fixture-project",
        content: "Valid row",
        buttonText: "View",
        buttonUrl: "https://example.test/item",
        _creationTime: 1_700_000_000_000,
      },
      { _id: "empty-content", content: "" },
      { _id: "legacy-date", content: "Legacy date", _creationTime: "2024-01-01T00:30:00+02:00" },
      { _id: "missing-date", content: "Missing date" },
      { _id: "bad-timestamp", content: "Out of range date", _creationTime: 1e30 },
      { _id: "bad-timestamp-type", content: "Malformed date", _creationTime: "not-a-date" },
      { _id: "oversized-content", content: "x".repeat(281) },
      { _id: "field-shape-v2", content: { body: "unsupported revision" } },
      { _id: 42, content: "Numeric id" },
      null,
      "string row",
      { content: "Missing id" },
    ],
  }
  expect(parseHistoryPage(page)).toStrictEqual({
    cursor: "fixture-next-page",
    dropped: 7,
    records: [
      {
        notificationId: "valid",
        content: "Valid row",
        buttonText: "View",
        buttonUrl: "https://example.test/item",
        timestamp: "2023-11-14T22:13:20.000Z",
        creationTime: 1_700_000_000_000,
      },
      {
        notificationId: "legacy-date",
        content: "Legacy date",
        timestamp: "2023-12-31T22:30:00.000Z",
        creationTime: Date.parse("2023-12-31T22:30:00.000Z"),
      },
      { notificationId: "missing-date", content: "Missing date" },
      { notificationId: "bad-timestamp", content: "Out of range date" },
      { notificationId: "bad-timestamp-type", content: "Malformed date" },
    ],
  })

  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(page)))
  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const list = await screen.findByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent)).toEqual([
    "Legacy date",
    "Valid row",
    "Missing date",
    "Malformed date",
    "Out of range date",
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

it.each([
  { success: false, notifications: [] },
  { success: true, notifications: [{ _id: "malformed", content: null }] },
])("keeps confirmed history on an invalid page and accepts a legitimate empty retry", async (invalidPage) => {
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(Response.json({
      success: true, notifications: [{ _id: "old", content: "Confirmed row", _creationTime: "invalid date" }],
    }))
    .mockResolvedValueOnce(Response.json(invalidPage))
    .mockResolvedValueOnce(Response.json({ success: true, notifications: [] }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="invalid-history" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const row = (await screen.findByText("Confirmed row")).closest("li")!
  expect(row.querySelector("time")).toBeNull()

  await act(async () => { socketHandlers.connect() })
  expect(await screen.findByText("Unable to load notifications. Please try again.")).toBeDefined()
  expect(screen.getByText("Confirmed row")).toBeDefined()
  expect(screen.queryByText("No notifications yet")).toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "Retry loading notifications" }))
  expect(await screen.findByText("No notifications yet")).toBeDefined()
})
