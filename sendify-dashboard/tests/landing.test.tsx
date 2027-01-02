import { existsSync } from "node:fs"
import { join } from "node:path"
import { render, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { Sendify } from "../../sendify/src/Sendify"
import HeroSection from "../components/HeroSection"

vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }))

const docsOrigin = "https://docs.sendify.100xbuild.com"

it("states the use case, walks through it, and links each capability to a page that exists", () => {
  render(<HeroSection />)

  expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("In-app notifications for React and Next.js")
  expect(screen.getByRole("link", { name: "Create a project" })).toHaveAttribute("href", "/onboarding")

  const walkthrough = within(screen.getByRole("region", { name: "From new project to first notification" }))
  expect(walkthrough.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
    "1. Create a project", "2. Send from your server", "3. Your user sees it",
  ])

  const capabilities = within(screen.getByRole("region", { name: "What you get" })).getAllByRole("listitem")
  expect(capabilities.length).toBeGreaterThan(0)
  for (const href of [
    screen.getByRole("link", { name: "Read the setup guide" }).getAttribute("href")!,
    ...capabilities.map((item) => within(item).getByRole("link").getAttribute("href")!),
  ]) {
    const path = href.startsWith(docsOrigin)
      ? join("../sendify-docs", `${href.slice(docsOrigin.length)}.mdx`)
      : join("app/(main)", href, "page.tsx")
    expect(existsSync(path), `${href} should be served by ${path}`).toBe(true)
  }

  // The SDK has no audience segments or engagement tracking.
  expect(document.body).not.toHaveTextContent(/segment|analytics|open rate|mobile|desktop/i)
})

it("shows a send example that the SDK's sender accepts", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ success: true, notificationId: "fixture-notification" }))
  vi.stubGlobal("fetch", send)
  try {
    render(<HeroSection />)
    const example = screen.getByLabelText("Example send").textContent!
    const call = example.match(/^await sendify\.(\w+)\(\s*([\s\S]*?),?\s*\)$/)
    if (!call) throw new Error(`Unexpected example: ${example}`)
    const sender = Object.assign(Object.create(Sendify.prototype), {
      baseUrl: "https://api.example.test", apiKey: "fixture-key", projectId: "fixture-project",
    }) as Sendify
    await sender[call[1] as "sendNotifications"](...(JSON.parse(`[${call[2]}]`) as [string[], string]))
    expect(JSON.parse(send.mock.calls[0]![1].body)).toMatchObject({
      userIds: ["acct_7k2m9x"], content: "Order 1042 has shipped.",
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
