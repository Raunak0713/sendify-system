import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

describe("NotificationFeed focus", () => {
  it("returns focus to the controlling bell when closed with Escape or its close button", () => {
    render(<NotificationFeed userId="focus-fixture" />)
    const bell = screen.getByRole("button", { name: /^notifications/i })
    fireEvent.click(bell)
    expect(document.activeElement).toBe(bell)

    const close = screen.getByRole("button", { name: "Close notifications" })
    close.focus()
    fireEvent.keyDown(close, { key: "Escape" })
    expect(document.activeElement).toBe(bell)
    expect(bell.getAttribute("aria-expanded")).toBe("false")
    expect(document.getElementById(bell.getAttribute("aria-controls")!)?.hasAttribute("inert")).toBe(true)

    fireEvent.click(bell)
    fireEvent.click(screen.getByRole("button", { name: "Close notifications" }))
    expect(document.activeElement).toBe(bell)
    expect(bell.getAttribute("aria-expanded")).toBe("false")
  })

  it("defers to host focus when dismissed by an outside pointer", () => {
    render(
      <>
        <NotificationFeed userId="focus-fixture" />
        <button type="button">Host action</button>
      </>,
    )
    const bell = screen.getByRole("button", { name: /^notifications/i })
    const hostAction = screen.getByRole("button", { name: "Host action" })
    fireEvent.click(bell)
    fireEvent.pointerDown(screen.getByRole("dialog"))
    expect(bell.getAttribute("aria-expanded")).toBe("true")

    hostAction.focus()
    fireEvent.pointerDown(hostAction)
    expect(bell.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(hostAction)
  })
})
