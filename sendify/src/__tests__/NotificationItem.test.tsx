import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationItem } from "../components/NotificationItem"
import { defaultMessages } from "../messages"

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

it("describes the age of a notification, and omits an unknown one", () => {
  const now = new Date(2027, 0, 2, 13, 0)
  const age = (...date: [number, number, number, number, number]) => defaultMessages.sentAt({ date: new Date(...date), now })
  expect(age(2027, 0, 2, 13, 1)).toBe("Just now")
  expect(age(2027, 0, 2, 12, 14)).toBe("46 min ago")
  expect(age(2027, 0, 2, 10, 0)).toBe("3 hr ago")
  expect(age(2027, 0, 1, 23, 0)).toBe("Yesterday")
  expect(age(2026, 11, 12, 9, 0)).toBe("12 Dec 2026")

  const { container } = render(
    <NotificationItem theme="light" onDelete={() => {}} notification={{ notificationId: "legacy", content: "No time" }} />,
  )
  expect(container.querySelector("time")).toBeNull()
})
