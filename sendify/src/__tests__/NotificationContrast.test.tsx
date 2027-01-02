import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { createStyles } from "../styles"

function luminance(hex: string) {
  const value = hex.replace("#", "")
  const channels = [0, 2, 4].map((offset) => {
    const channel = parseInt(value.slice(offset, offset + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrast(foreground: string, background: string) {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

function stubMatchMedia(matches: (query: string) => boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each(["light", "dark"] as const)("%s theme contrast", (theme) => {
  const styles = createStyles(theme)
  const { surface, arrival, notice, text, soft, line, focus } = styles.colors

  it("keeps text readable on every surface it appears on", () => {
    for (const background of [surface, arrival, notice]) {
      expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(soft, surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(styles.primaryButton.color, styles.primaryButton.background)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(styles.badge.color, styles.badge.background)).toBeGreaterThanOrEqual(4.5)
  })

  it("keeps outlines and the focus ring visible", () => {
    for (const background of [surface, arrival, notice]) {
      expect(contrast(line, background)).toBeGreaterThanOrEqual(3)
      expect(contrast(focus, background)).toBeGreaterThanOrEqual(3)
    }
  })
})

describe("forced colors", () => {
  it("focuses the close button with the system highlight", () => {
    stubMatchMedia((query) => query === "(forced-colors: active)")

    render(<NotificationFeed userId="forced-colors-fixture" />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const close = screen.getByRole("button", { name: "Close notifications" })
    fireEvent.focus(close)
    expect(close.style.outline).toMatch(/^2px solid highlight$/i)
    fireEvent.blur(close)
    expect(close.style.outline).toBe("")
  })
})
