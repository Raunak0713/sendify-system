import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useMutation, useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import PlaygroundPage from "../app/(main)/dashboard/playground/page"

vi.mock("convex/react", () => ({ useMutation: vi.fn(), useQuery: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it("names the playground fields and keeps the draft through validation and a rejected send", async () => {
  const projectId = "playground-project-fixture"
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) => {
    switch (getFunctionName(reference)) {
      case "project:getAllProjects": return [
        { _id: projectId, name: "Fixture project" }, { _id: "other-project-fixture", name: "Other project" },
      ]
      case "owner:checkExisting": return { totalCredits: 5, notificationSent: 0 }
      default: return []
    }
  })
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

it("waits for account quota and prevents sending at zero balance", async () => {
  const projectId = "playground-project-fixture"
  let owner: { totalCredits: number; notificationSent: number } | undefined
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) => {
    switch (getFunctionName(reference)) {
      case "project:getAllProjects": return [{ _id: projectId, name: "Fixture project" }]
      case "owner:checkExisting": return owner
      default: return []
    }
  })
  vi.stubEnv("NEXT_PUBLIC_SOCKET_SERVER_URL", "")
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://preview-test.convex.cloud")
  const send = vi.fn()
  vi.stubGlobal("fetch", send)

  const user = userEvent.setup()
  const page = render(<PlaygroundPage />)
  // The only project is selected, and the page names it.
  expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue(projectId)
  expect(screen.getByText("Fixture project", { selector: "strong" })).toBeVisible()
  await user.type(screen.getByRole("textbox", { name: "Content" }), "Draft")
  const submit = screen.getByRole("button", { name: "Send Test Notification" })
  expect(screen.getByText("preview-test.convex.cloud")).toBeVisible()
  expect(submit).toHaveAccessibleDescription(/uses one notification.*Checking account quota/)
  expect(submit).toBeDisabled()

  owner = { totalCredits: 5, notificationSent: 500 }
  page.rerender(<PlaygroundPage />)
  expect(submit).toHaveAccessibleDescription(/Remaining account quota: 0/)
  expect(screen.getByRole("link", { name: "View Billing" })).toHaveAttribute("href", "/dashboard/billing")
  expect(submit).toBeDisabled()
  await user.click(submit)
  expect(send).not.toHaveBeenCalled()
})

it.each(["before", "after"])("creates a first project and continues in the composer when the list updates %s the reply", async (order) => {
  const created = { _id: "created-project-fixture", name: "First project" }
  let projects: (typeof created)[] = []
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) => {
    switch (getFunctionName(reference)) {
      case "project:getAllProjects": return projects
      case "owner:checkExisting": return { totalCredits: 5, notificationSent: 0 }
      default: return []
    }
  })
  const reply = Promise.withResolvers<{ projectId: string }>()
  const create = vi.fn(() => reply.promise)
  vi.mocked(useMutation).mockReturnValue(Object.assign(create, { withOptimisticUpdate: vi.fn() }))
  vi.stubEnv("NEXT_PUBLIC_SOCKET_SERVER_URL", "")

  const user = userEvent.setup()
  const page = render(<PlaygroundPage />)
  const opener = screen.getByRole("button", { name: "Create a project" })
  await user.click(opener)
  await user.keyboard("{Escape}")
  await waitFor(() => expect(opener).toHaveFocus())

  await user.click(opener)
  await user.type(screen.getByRole("textbox", { name: "Project Name" }), "First project{Enter}")
  expect(create).toHaveBeenCalledWith({ name: "First project" })

  const updateList = () => {
    projects = [created]
    page.rerender(<PlaygroundPage />)
  }
  const sendReply = () => act(async () => reply.resolve({ projectId: created._id }))
  if (order === "before") {
    updateList()
    await sendReply()
  } else {
    await sendReply()
    updateList()
  }

  await waitFor(() => expect(screen.getByRole("textbox", { name: "Content" })).toHaveFocus())
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue(created._id)
  await user.keyboard("Hello")
  expect(screen.getByRole("button", { name: "Send Test Notification" })).toBeEnabled()
})
