import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationItem } from "../components/NotificationItem"

it("shows the message and hides unsupported legacy actions", () => {
  const props = { theme: "light" as const, onDelete: vi.fn() }
  const notification = { notificationId: "legacy", content: "Legacy message", buttonText: "View" }
  const { rerender } = render(<NotificationItem {...props} notification={notification} />)
  expect(screen.getByText("Legacy message")).toBeTruthy()
  expect(screen.queryByRole("link")).toBeNull()

  for (const buttonUrl of ["/relative", "mailto:team@example.test", "https://user@example.test"]) {
    rerender(<NotificationItem {...props} notification={{ ...notification, buttonUrl }} />)
    expect(screen.queryByRole("link")).toBeNull()
  }

  const buttonUrl = "https://example.test/details"
  rerender(<NotificationItem {...props} notification={{ ...notification, buttonUrl }} />)
  expect(screen.getByRole("link", { name: /^View: / }).getAttribute("href")).toBe(buttonUrl)
})
