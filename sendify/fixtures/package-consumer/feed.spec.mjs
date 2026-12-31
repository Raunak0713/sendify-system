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
