import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { createStyles } from "../styles"

// Representative host surfaces the light card and rows paint over.
const lightSurfaces = ["#FFFFFF", "#FFF8F0", "#FDFCF8"]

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

function gradientStops(gradient: string) {
  return gradient.match(/#[0-9A-Fa-f]{6}/g) ?? []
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

describe("light theme contrast", () => {
  const styles = createStyles("light")

  it("uses an opaque supporting-text color that clears 4.5:1 on light surfaces", () => {
    for (const color of [styles.emptySubtitle.color, styles.errorMessage.color, styles.loadingContainer.color]) {
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/)
      for (const surface of lightSurfaces) expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("gives gradient titles and footer text stops that clear 4.5:1", () => {
    for (const gradient of [styles.title.background, styles.footerHighlight.background]) {
      const stops = gradientStops(String(gradient))
      expect(stops.length).toBe(2)
      for (const stop of stops) {
        for (const surface of lightSurfaces) expect(contrast(stop, surface)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

it("keeps dark theme supporting text and the focus outline readable on opaque card surfaces", () => {
  const styles = createStyles("dark")
  const surfaces = gradientStops(styles.card.background)
  const [outlineColor = ""] = gradientStops(styles.focusRing.outline)

  expect(surfaces).toHaveLength(2)
  expect(styles.emptySubtitle.color).toMatch(/^#[0-9A-Fa-f]{6}$/)
  for (const surface of surfaces) {
    expect(contrast(styles.emptySubtitle.color, surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(outlineColor, surface)).toBeGreaterThanOrEqual(3)
  }
})

describe("forced colors", () => {
  it("renders the heading and footer as system text instead of transparent gradient text", async () => {
    stubMatchMedia((query) => query === "(forced-colors: active)")

    render(<NotificationFeed userId="forced-colors-fixture" />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const heading = within(screen.getByRole("dialog")).getByRole("heading", { name: "Notifications" })
    await waitFor(() => expect(heading.style.color).toBe("canvastext"))

    const footerHighlight = screen.getByText("Sendify")
    expect(footerHighlight.style.color).toBe("canvastext")
    expect(footerHighlight.style.getPropertyValue("-webkit-text-fill-color")).toBe("canvastext")
    expect(String(footerHighlight.style.background)).toBe("none")

    const close = screen.getByRole("button", { name: "Close notifications" })
    fireEvent.focus(close)
    expect(close.style.outline).toMatch(/^2px solid highlight$/i)
    fireEvent.blur(close)
    expect(close.style.outline).toBe("")
  })
})
