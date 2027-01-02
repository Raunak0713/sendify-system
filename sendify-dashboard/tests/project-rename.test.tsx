/// <reference types="vite/client" />

import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { convexTest } from "convex-test"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { beforeEach, expect, it, vi } from "vitest"
import ProjectPage from "../app/(main)/dashboard/projects/[projectId]/page"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

const route = vi.hoisted(() => ({ projectId: "", tab: "general" }))

vi.mock("convex/react", () => ({ useAction: vi.fn(), usePaginatedQuery: vi.fn(), useMutation: vi.fn(), useQuery: vi.fn() }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ projectId: route.projectId }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(`tab=${route.tab}`),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const modules = import.meta.glob("../convex/**/*.ts")

beforeEach(() => { route.tab = "general" })

async function openSettings() {
  const owner = convexTest(schema, modules).withIdentity({ subject: "rename-fixture-owner" })
  await owner.mutation(api.owner.createOwner, { name: "Fixture", email: "rename@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Original name" })
  route.projectId = projectId

  let project = await owner.query(api.project.getProjectById, { projectId })
  vi.mocked(usePaginatedQuery).mockReturnValue({ results: [], status: "Exhausted", loadMore: vi.fn(), isLoading: false })
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    {
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectById)) return project
    return getFunctionName(reference) === getFunctionName(api.notification.getPlaygroundNotifications) ? [] : undefined
  })
  vi.mocked(useMutation).mockImplementation((reference) => Object.assign(
    (args: Record<string, unknown> = {}) => owner.mutation(reference, args),
    { withOptimisticUpdate: vi.fn() },
  ))

  const view = render(<ProjectPage />)
  return {
    user: userEvent.setup(),
    input: () => screen.getByRole("textbox", { name: "Project name" }),
    savedName: async () => (await owner.query(api.project.getProjectById, { projectId }))?.project.name,
    renameElsewhere: (name: string) => owner.mutation(api.project.changeProjectName, { id: projectId as Id<"projects">, name }),
    async receiveUpdate() {
      project = await owner.query(api.project.getProjectById, { projectId })
      act(() => view.rerender(<ProjectPage />))
    },
    showTab(tab: string) {
      route.tab = tab
      view.rerender(<ProjectPage />)
    },
  }
}

it("keeps an unsaved name through a rename elsewhere until the operator overwrites it", async () => {
  const settings = await openSettings()
  const { user, input } = settings

  await settings.renameElsewhere("First remote name")
  await settings.receiveUpdate()
  expect(input()).toHaveValue("First remote name")

  await user.clear(input())
  await user.type(input(), "My draft")
  await settings.renameElsewhere("Second remote name")
  await settings.receiveUpdate()
  expect(input()).toHaveValue("My draft")
  expect(input()).toHaveAccessibleDescription(/renamed to “Second remote name”/)

  settings.showTab("setup")
  settings.showTab("general")
  expect(input()).toHaveValue("My draft")

  await user.click(screen.getByRole("button", { name: "Overwrite with my name" }))
  await expect(settings.savedName()).resolves.toBe("My draft")
  await settings.receiveUpdate()
  expect(input()).toHaveValue("My draft")
  expect(input()).not.toHaveAccessibleDescription()
  expect(screen.getByRole("button", { name: "Save changes" })).toBeVisible()
})

it("lets the operator drop the draft for the saved name", async () => {
  const settings = await openSettings()
  const { user, input } = settings
  await user.type(input(), " draft")
  await settings.renameElsewhere("Remote name")
  await settings.receiveUpdate()
  await user.click(screen.getByRole("button", { name: "Use the saved name" }))
  expect(input()).toHaveValue("Remote name")
  expect(input()).toHaveFocus()
  expect(screen.queryByRole("button", { name: "Use the saved name" })).not.toBeInTheDocument()
  await expect(settings.savedName()).resolves.toBe("Remote name")
})

it("refuses to overwrite a rename that has not reached the page yet", async () => {
  const settings = await openSettings()
  const { user, input } = settings
  await user.clear(input())
  await user.type(input(), "My draft{Enter}")
  await expect(settings.savedName()).resolves.toBe("My draft")
  await settings.receiveUpdate()

  await user.type(input(), " two")
  await settings.renameElsewhere("Unseen name")
  await user.click(screen.getByRole("button", { name: "Save changes" }))
  await expect(settings.savedName()).resolves.toBe("Unseen name")
  expect(input()).toHaveValue("My draft two")
  await settings.receiveUpdate()
  expect(input()).toHaveAccessibleDescription(/renamed to “Unseen name”/)
})
