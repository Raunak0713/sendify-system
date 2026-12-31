import { expect, test } from "@playwright/test"

test("opens the packed feed and shows synthetic history", async ({ page }, { project }) => {
  const content = "Notification from the packed SDK"
  const browserErrors = []
  const historyRequests = []

  page.on("pageerror", (error) => browserErrors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text())
  })

  await page.route("**/api/v1/get-notifications", async (route) => {
    historyRequests.push(route.request().method())
    await route.fulfill({
      json: { success: true, notifications: [{ _id: "fixture-notification", content }] },
    })
  })

  const response = await page.goto("./")
  expect(response?.ok()).toBe(true)
  if (project.name === "Next App Router") {
    const html = await response.text()
    expect(html).toContain('data-sender-ready="true"')
    expect(html).toContain('aria-label="Notifications')
  }

  const bell = page.getByRole("button", { name: /^Notifications/ })
  await bell.click()
  await expect(page.getByRole("dialog", { name: "Notifications" }).getByText(content)).toBeVisible()
  await expect(bell).toHaveAttribute("aria-expanded", "true")
  expect(historyRequests).toEqual(["POST"])
  expect(browserErrors).toEqual([])
})
