import { expect, test } from "@playwright/test"

const appRouter = process.env.SDK_CONSUMER_TARGET === "next"
const notification = "Message from the packed SDK fixture"

test("the packed browser entry opens the feed and renders history", async ({ page, request }) => {
  if (appRouter) {
    const response = await request.get("/")
    expect(response.ok()).toBe(true)
    expect(await response.text()).toContain('aria-label="Notifications')
  }

  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  await page.route("**/api/v1/get-notifications", async (route) => {
    expect(route.request().method()).toBe("POST")
    expect(route.request().headers().authorization).toBe(`Bearer ${"a".repeat(43)}`)
    await route.fulfill({
      json: {
        success: true,
        notifications: [{ _id: "fixture-notification", content: notification }],
      },
    })
  })

  await page.goto("/")
  await expect(page.getByRole("heading", { name: appRouter ? "SDK App Router consumer" : "SDK React consumer" })).toBeVisible()
  const bell = page.getByRole("button", { name: /^Notifications/ })
  await expect(bell).toHaveAccessibleName("Notifications (1 notification)")
  await expect(bell).toHaveAttribute("aria-expanded", "false")
  await bell.click()
  await expect(bell).toHaveAttribute("aria-expanded", "true")
  const dialog = page.getByRole("dialog", { name: "Notifications" })
  await expect(dialog.getByText(notification)).toBeVisible()
  expect(errors).toEqual([])
})

const narrowScenarios = [
  { theme: "dark", reducedMotion: "no-preference", titleColor: "rgb(255, 77, 0)" },
  { theme: "light", reducedMotion: "reduce", titleColor: "rgb(178, 58, 0)" },
]

for (const { theme, reducedMotion, titleColor } of narrowScenarios) {
  test(`the packed feed works inside a clipped host form at 320px with ${theme} theme and ${reducedMotion} motion`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 400 })
    await page.emulateMedia({ reducedMotion })
    let initialRequest = true
    await page.route(/\/api\/v1\/get-notifications(?:\?|$)/, async (route) => {
      const older = new URL(route.request().url()).searchParams.has("cursor")
      if (initialRequest) {
        initialRequest = false
        await route.fulfill({ status: 503, json: { success: false } })
        return
      }
      await route.fulfill({
        json: {
          success: true,
          notifications: older
            ? [{ _id: "older-notification", content: "Older notification" }]
            : [{
                _id: "fixture-notification",
                content: notification,
                buttonText: "Open details",
                buttonUrl: "https://example.test/details",
              }],
          nextCursor: older ? undefined : "older-page",
        },
      })
    })
    await page.route("**/api/v1/delete-notifications", async (route) => {
      expect(route.request().method()).toBe("POST")
      expect(route.request().postDataJSON()).toEqual({ notificationId: "fixture-notification" })
      await route.fulfill({ json: { success: true } })
    })

    await page.goto("/")
    if (theme === "light") await page.getByRole("button", { name: "Switch to light theme" }).click()

    const bell = page.getByRole("button", { name: /^Notifications/ })
    const dialog = page.getByRole("dialog", { name: "Notifications" })
    const heading = dialog.getByRole("heading", { name: "Notifications" })
    const close = dialog.getByRole("button", { name: "Close notifications" })
    const list = dialog.getByRole("region", { name: "Notifications list" })
    const action = dialog.getByRole("link", { name: "Open details" })
    const row = dialog.getByRole("listitem").filter({ hasText: notification })
    const dismiss = row.getByRole("button", { name: "Dismiss notification" })
    const submissions = page.getByRole("status", { name: "Host submissions" })

    await bell.focus()
    await page.keyboard.press("Enter")
    await expect(bell).toHaveAttribute("aria-expanded", "true")
    await expect(dialog).toBeInViewport({ ratio: 1 })
    await expect(heading).toHaveCSS("background-image", new RegExp(titleColor.replace(/[()]/g, "\\$&")))
    if (reducedMotion === "reduce") {
      const content = dialog.locator(":scope > div")
      await expect(content).toHaveCSS("transform", "none")
      await expect(content).toHaveCSS("opacity", "1")
    }

    const retry = dialog.getByRole("button", { name: "Retry loading notifications" })
    await retry.click()
    await expect(bell).toHaveAccessibleName("Notifications (1 notification)")
    await bell.focus()

    await page.keyboard.press("Tab")
    await expect(close).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(list).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(dismiss).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(action).toBeFocused()
    await expect(action).toHaveAttribute("href", "https://example.test/details")
    await expect(action).toBeInViewport({ ratio: 1 })
    await action.click({ trial: true })

    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await expect(bell).toBeFocused()

    await page.keyboard.press("Space")
    await expect(bell).toHaveAttribute("aria-expanded", "true")
    await expect(dialog).toBeVisible()
    const older = dialog.getByRole("button", { name: "Load older notifications" })
    await older.click()
    await expect(dialog.getByText("Older notification")).toBeVisible()

    await dismiss.click()
    await expect(row).toBeHidden()
    await expect(dialog.getByRole("button", { name: "Dismiss notification" })).toBeFocused()
    await close.click()
    await expect(dialog).toBeHidden()
    await expect(bell).toBeFocused()

    await expect(submissions).toHaveText("0")
    await page.getByRole("button", { name: "Submit host form" }).click()
    await expect(submissions).toHaveText("1")
  })
}
