import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { NotificationItem } from "../components/NotificationItem"

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

const base = { theme: "dark" as const, onDelete: vi.fn() }

afterEach(() => {
  vi.unstubAllGlobals()
})

it("renders an approved HTTPS action with new-tab protections", () => {
  render(
    <NotificationItem
      {...base}
      notification={{
        notificationId: "approved",
        content: "Row content",
        buttonText: "Open dashboard",
        buttonUrl: "https://app.example.test/details",
      }}
    />,
  )
  const link = screen.getByRole("link", { name: "Open dashboard: Row content (opens in a new tab)" })
  expect(link.getAttribute("href")).toBe("https://app.example.test/details")
  expect(link.getAttribute("target")).toBe("_blank")
  expect(link.getAttribute("rel")).toBe("noopener noreferrer")
})

it.each([
  { label: "plain HTTP", buttonUrl: "http://app.example.test/details" },
  { label: "embedded credentials", buttonUrl: "https://user:secret@app.example.test/details" },
  { label: "a non-web scheme", buttonUrl: "javascript:alert(1)" },
  { label: "a relative path", buttonUrl: "/details" },
  { label: "a URL without a delimiter", buttonUrl: "https:app.example.test/details" },
  { label: "an empty userinfo component", buttonUrl: "https://@app.example.test/details" },
])("degrades a rejected destination (%s) to plain text", ({ buttonUrl }) => {
  render(
    <NotificationItem
      {...base}
      notification={{ notificationId: "rejected", content: "Row content", buttonText: "Blocked", buttonUrl }}
    />,
  )
  expect(screen.queryByRole("link")).toBeNull()
  expect(screen.getByText("Blocked").tagName).toBe("SPAN")
})

it("names the notification in repeated controls and announces the new tab", () => {
  const long = "🎉".repeat(80)
  render(
    <ul>
      {[["first", "Order 41 shipped"], ["second", "Order 42\n shipped"], ["third", long]].map(([notificationId, content]) => (
        <NotificationItem
          {...base}
          key={notificationId}
          notification={{ notificationId, content, buttonText: "View", buttonUrl: "https://app.example.test/orders" }}
        />
      ))}
    </ul>,
  )
  const contexts = ["Order 41 shipped", "Order 42 shipped", `${"🎉".repeat(60)}…`]
  expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")))
    .toEqual(contexts.map((context) => `Dismiss notification: ${context}`))
  const links = screen.getAllByRole("link")
  expect(links.map((link) => link.getAttribute("aria-label")))
    .toEqual(contexts.map((context) => `View: ${context} (opens in a new tab)`))
  for (const link of links) {
    expect(link.textContent).toBe("View")
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  }
})

it("applies host-specific origin restrictions from the feed", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({
    success: true,
    notifications: [
      { _id: "allowed", content: "Allowed row", buttonText: "Allowed", buttonUrl: "https://trusted.example.test/open" },
      { _id: "blocked", content: "Blocked row", buttonText: "Blocked", buttonUrl: "https://other.example.test/open" },
    ],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  render(
    <NotificationFeed
      userId="action-fixture"
      getRecipientSession={session}
      allowedActionOrigins={["https://trusted.example.test"]}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("Allowed row")).toBeDefined()
  const links = screen.getAllByRole("link")
  expect(links).toHaveLength(1)
  expect(links[0].textContent).toBe("Allowed")
  expect(screen.getByText("Blocked").tagName).toBe("SPAN")
})

it("rejects an invalid origin policy locally", () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  expect(() => render(
    <NotificationFeed userId="action-fixture" allowedActionOrigins={["http://insecure.example.test"]} />,
  )).toThrow("Sendify: allowedActionOrigins entries must be absolute https origins")
  expect(() => render(
    <NotificationFeed userId="action-fixture" allowedActionOrigins={["not-a-url"]} />,
  )).toThrow("Sendify: allowedActionOrigins entries must be absolute https origins")
  vi.restoreAllMocks()
})
