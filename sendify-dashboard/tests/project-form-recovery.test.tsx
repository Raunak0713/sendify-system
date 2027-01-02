import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { getFunctionName, type FunctionReturnType } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import ProjectPage from "../app/(main)/dashboard/projects/[projectId]/page"
import ProjectsPage from "../app/(main)/dashboard/projects/page"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"

const { push } = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock("convex/react", () => ({ useAction: vi.fn(), usePaginatedQuery: vi.fn(), useMutation: vi.fn(), useQuery: vi.fn() }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "fixture-project-id" }),
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams("tab=setup"),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))

afterEach(() => vi.resetAllMocks())

it("keeps the draft through validation and a failed mutation, guards pending submits, and focuses project setup", async () => {
  vi.mocked(usePaginatedQuery).mockReturnValue({ results: [], status: "Exhausted", loadMore: vi.fn(), isLoading: false })
  const projectId = "fixture-project-id" as Id<"projects">
  const draft = "  Recovery fixture  "
  const project = { _id: projectId, _creationTime: 0, name: "Recovery fixture" }
  const firstRequest = Promise.withResolvers<{ projectId: Id<"projects"> }>()
  const secondRequest = Promise.withResolvers<{ projectId: Id<"projects"> }>()
  const create = vi.fn().mockReturnValueOnce(firstRequest.promise).mockReturnValueOnce(secondRequest.promise)
  let detailsLoaded = false
  vi.mocked(useMutation).mockImplementation((reference) => {
    const mutation = getFunctionName(reference) === getFunctionName(api.project.createProject) ? create : vi.fn()
    return Object.assign(mutation, { withOptimisticUpdate: vi.fn() })
  })
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) => {
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectById)) {
      return detailsLoaded ? { project, sendKey: { configured: false, version: 0 } } : undefined
    }
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectStats)) return undefined
    if (getFunctionName(reference) === getFunctionName(api.owner.checkExisting)) return undefined
    return []
  })

  const user = userEvent.setup()
  const { rerender } = render(<ProjectsPage />)
  const opener = screen.getByRole("button", { name: "New project" })
  opener.focus()
  await user.keyboard("{Enter}")

  const dialog = within(screen.getByRole("dialog", { name: "Create a project" }))
  const name = dialog.getByRole("textbox", { name: "Project name" })
  const submit = dialog.getByRole("button", { name: "Create project" })
  expect(name).toHaveFocus()

  await user.keyboard("{Enter}")
  expect(name).toHaveAccessibleDescription("Project name is required")
  expect(name).toHaveFocus()
  expect(create).not.toHaveBeenCalled()

  const tooLong = "x".repeat(65)
  await user.paste(tooLong)
  await user.click(submit)
  expect(name).toHaveValue(tooLong)
  expect(name).toHaveAccessibleDescription("Project name must be 64 characters or less")
  expect(name).toHaveAttribute("aria-invalid", "true")
  expect(name).toHaveFocus()
  expect(create).not.toHaveBeenCalled()

  await user.clear(name)
  await user.type(name, draft)
  expect(name).not.toHaveAttribute("aria-invalid")
  await user.keyboard("{Enter}")
  const pending = dialog.getByRole("button", { name: "Creating project…" })
  expect(pending).toBeDisabled()
  expect(dialog.getByRole("status")).toHaveTextContent("Creating project…")
  expect(name).toHaveAttribute("readonly")
  await user.keyboard("{Enter}{Escape}")
  await user.click(pending)
  const form = name.closest("form")
  if (!form) throw new Error("Expected the name field inside a form")
  fireEvent.submit(form)
  expect(name).toBeVisible()
  expect(create.mock.calls).toEqual([[{ name: "Recovery fixture" }]])

  firstRequest.reject(new Error("Fixture service unavailable"))
  expect(await dialog.findByRole("alert")).toHaveTextContent("Could not create the project. Try again.")
  expect(name).toHaveAccessibleDescription("Could not create the project. Try again.")
  expect(name).toHaveValue(draft)
  expect(name).toHaveFocus()
  expect(push).not.toHaveBeenCalled()

  await user.click(dialog.getByRole("button", { name: "Create project" }))
  secondRequest.resolve({ projectId })
  await waitFor(() => expect(push.mock.calls).toEqual([[`/dashboard/projects/${projectId}?tab=setup`]]))
  expect(create.mock.calls).toEqual([[{ name: "Recovery fixture" }], [{ name: "Recovery fixture" }]])

  rerender(<ProjectPage />)
  expect(screen.queryByRole("heading", { name: project.name })).not.toBeInTheDocument()
  detailsLoaded = true
  rerender(<ProjectPage />)
  const heading = await screen.findByRole("heading", { name: project.name })
  expect(heading).toHaveFocus()
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true")
})

it("returns focus to the opener when a user cancels the empty-state form", async () => {
  vi.mocked(useQuery).mockReturnValue([])
  const user = userEvent.setup()
  render(<ProjectsPage />)
  const opener = screen.getByRole("button", { name: "Create your first project" })
  await user.click(opener)
  await user.keyboard("{Escape}")
  await waitFor(() => expect(opener).toHaveFocus())
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

it("shows saved deletion progress and lets the owner retry a recoverable failure", async () => {
  const deletionId = "fixture-deletion-id" as Id<"projectDeletions">
  let status: FunctionReturnType<typeof api.projectDeletion.getRecent> = [{
    _id: deletionId, projectName: "Large project", recordsRemoved: 50, completedAt: undefined, lastError: undefined,
  }]
  const retry = vi.fn().mockResolvedValue(null)
  vi.mocked(useMutation).mockImplementation((reference) => Object.assign(
    getFunctionName(reference) === getFunctionName(api.projectDeletion.retry) ? retry : vi.fn(),
    { withOptimisticUpdate: vi.fn() },
  ))
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    getFunctionName(reference) === getFunctionName(api.projectDeletion.getRecent) ? status : [],
  )
  const { rerender } = render(<ProjectsPage />)
  const deletions = within(screen.getByRole("region", { name: "Project deletions" }))
  expect(deletions.getByRole("status")).toHaveTextContent("Deleting Large project… 50 records removed.")

  status = [{ ...status[0]!, lastError: "batch_failed" }]
  rerender(<ProjectsPage />)
  expect(deletions.getByRole("status")).toHaveTextContent("Deletion of Large project will retry automatically.")
  await userEvent.click(deletions.getByRole("button", { name: "Retry now" }))
  expect(retry).toHaveBeenCalledWith({ deletionId })

  status = [{
    _id: deletionId, recordsRemoved: 61, completedAt: 100, projectName: undefined, lastError: undefined,
  }]
  rerender(<ProjectsPage />)
  expect(deletions.getByRole("status")).toHaveTextContent("Project deletion completed. 61 records removed.")
  expect(deletions.queryByRole("button", { name: "Retry now" })).not.toBeInTheDocument()
})
