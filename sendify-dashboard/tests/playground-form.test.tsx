import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import PlaygroundPage from "../app/(main)/dashboard/playground/page"
import { api } from "../convex/_generated/api"

vi.mock("convex/react", () => ({ useQuery: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it("names the playground fields and keeps the draft through validation and a rejected send", async () => {
  const projectId = "playground-project-fixture"
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    getFunctionName(reference) === getFunctionName(api.project.getAllProjects) ? [{ _id: projectId, name: "Fixture project" }] : [],
  )
  vi.stubEnv("NEXT_PUBLIC_SOCKET_SERVER_URL", "")
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ success: false, error: "Insufficient notification quota" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ success: true, notificationId: "notification-fixture" }))
  vi.stubGlobal("fetch", send)

  const user = userEvent.setup()
  render(<PlaygroundPage />)

  const project = screen.getByRole("combobox", { name: "Project" })
  const content = screen.getByRole("textbox", { name: "Content" })
  const buttonText = screen.getByRole("textbox", { name: "Button text (optional)" })
  const buttonUrl = screen.getByRole("textbox", { name: "Button URL (optional)" })
  const recipient = screen.getByRole("textbox", { name: "Test user ID" })
  const submit = screen.getByRole("button", { name: "Send Test Notification" })

  expect(content).toHaveAccessibleDescription("0 of 280 characters")
  expect(recipient).toHaveAccessibleDescription("The live preview uses this recipient ID.")
  await user.tab()
  expect(project).toHaveFocus()
  await user.click(submit)
  expect(project).toHaveFocus()
  expect(project).toHaveAccessibleDescription("Select a project")
  expect(content).toHaveAccessibleDescription(/Notification content is required/)

  await user.selectOptions(project, projectId)
  await user.tab()
  expect(content).toHaveFocus()
  await user.keyboard("Keep this draft")
  await user.tab()
  expect(buttonText).toHaveFocus()
  await user.keyboard("Open details")
  await user.tab()
  expect(buttonUrl).toHaveFocus()
  await user.keyboard("/relative")
  await user.keyboard("{Enter}")

  expect(buttonUrl).toHaveFocus()
  expect(buttonUrl).toHaveAttribute("aria-invalid", "true")
  expect(buttonUrl).toHaveAccessibleDescription(/Enter an absolute HTTP or HTTPS URL without credentials/)
  expect(content).toHaveValue("Keep this draft")
  expect(send).not.toHaveBeenCalled()

  await user.clear(buttonUrl)
  await user.type(buttonUrl, "https://example.test/details")
  expect(buttonUrl).not.toHaveAttribute("aria-invalid")
  await user.keyboard("{Enter}")

  expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient notification quota")
  expect(content).toHaveValue("Keep this draft")
  expect(buttonText).toHaveValue("Open details")
  expect(buttonUrl).toHaveValue("https://example.test/details")
  expect(submit).toBeEnabled()

  await user.keyboard("{Enter}")
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  expect(send).toHaveBeenCalledTimes(2)
  for (const [url, request] of send.mock.calls) {
    expect(url).toBe("/api/v1/send-notifications")
    expect(JSON.parse(request.body)).toEqual({
      projectId,
      userIds: ["test-user-001"],
      content: "Keep this draft",
      buttonText: "Open details",
      buttonUrl: "https://example.test/details",
    })
  }
})
