// @vitest-environment jsdom
/// <reference types="vite/client" />

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import DashboardError from "../../sendify-test/app/(main)/dashboard/error"
import ProjectPage from "../../sendify-test/app/(main)/dashboard/projects/[projectId]/page"
import ProjectsPage from "../../sendify-test/app/(main)/dashboard/projects/page"
import OnboardingError from "../../sendify-test/app/(main)/onboarding/error"
import OnboardingLoading from "../../sendify-test/app/(main)/onboarding/loading"
import OnboardingPage from "../../sendify-test/app/(main)/onboarding/page"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const { auth, fetchMutation, redirect, refresh, useMutation, useQuery } = vi.hoisted(() => ({
  auth: vi.fn(),
  fetchMutation: vi.fn(),
  redirect: vi.fn((path: string) => { throw new Error(`redirect:${path}`) }),
  refresh: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}))
vi.mock("@clerk/nextjs/server", () => ({ auth }))
vi.mock("@clerk/clerk-react", () => ({ useAuth: () => ({ userId: "fixture-owner" }) }))
vi.mock("convex/nextjs", () => ({ fetchMutation }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }), useMutation, useQuery,
}))
vi.mock("next/navigation", () => ({
  redirect, useParams: () => ({ projectId: "fixture-project" }), useRouter: () => ({ refresh, push: vi.fn() }),
}))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://convex.fixture.test"))
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it("sends a signed-out visitor to sign in before onboarding", async () => {
  const redirectToSignIn = vi.fn(() => "sign-in")
  auth.mockResolvedValue({ userId: null, redirectToSignIn })
  expect(await OnboardingPage()).toBe("sign-in")
  expect(fetchMutation).not.toHaveBeenCalled()
})

it("explains slow and failed onboarding and creates one owner after a retry", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  auth.mockResolvedValue({ userId: "fixture-owner", getToken: async () => "fixture-token" })
  fetchMutation.mockRejectedValueOnce(new Error("Synthetic outage"))
    .mockImplementation((reference, input) => owner.mutation(reference, input))

  render(<OnboardingLoading />)
  expect(screen.getByRole("status").textContent).toContain("Setting up")
  cleanup()

  await expect(OnboardingPage()).rejects.toThrow("Synthetic outage")
  const reset = vi.fn()
  render(<OnboardingError reset={reset} />)
  expect(screen.getByRole("alert").textContent).toContain("Trying again is safe")
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  await waitFor(() => expect(reset).toHaveBeenCalledOnce())
  expect(refresh).toHaveBeenCalledOnce()

  await expect(OnboardingPage()).rejects.toThrow("redirect:/dashboard/projects")
  await expect(OnboardingPage()).rejects.toThrow("redirect:/dashboard/projects")
  expect(await backend.run(({ db }) => db.query("owners").collect())).toHaveLength(1)
})

it("tells loading projects apart from an empty account", () => {
  useQuery.mockReturnValue(undefined)
  const page = render(<ProjectsPage />)
  expect(screen.getByRole("status").textContent).toBe("Loading projects…")
  expect(screen.queryByText(/no projects yet/)).toBeNull()

  useQuery.mockReturnValue([{ _id: "fixture-project", name: "Existing project" }])
  page.rerender(<ProjectsPage />)
  expect(screen.getByText("Existing project")).toBeTruthy()

  useQuery.mockReturnValue([])
  page.rerender(<ProjectsPage />)
  expect(screen.getByText(/no projects yet/)).toBeTruthy()
  expect(screen.getByRole("button", { name: "Create Project" })).toBeTruthy()
})

it("distinguishes pending, missing, failed, and empty projects and adds a first recipient", async () => {
  useQuery.mockReturnValue(undefined)
  const page = render(<ProjectPage />)
  expect(screen.getByRole("status").textContent).toBe("Loading project…")

  useQuery.mockReturnValue(null)
  page.rerender(<ProjectPage />)
  expect(screen.getByRole("link", { name: "Back to projects" }).getAttribute("href")).toBe("/dashboard/projects")
  page.unmount()

  render(<DashboardError reset={vi.fn()} />)
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
  cleanup()

  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  await owner.mutation(api.owner.createOwner, {})
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Empty project" })
  expect(await owner.query(api.project.getProjectById, { projectId: "malformed" })).toBeNull()
  let details = await owner.query(api.project.getProjectById, { projectId })
  let failures = 1
  useQuery.mockImplementation(() => details)
  useMutation.mockImplementation((reference) => async (input: Record<string, unknown>) => {
    const result = await owner.mutation(reference, input)
    details = await owner.query(api.project.getProjectById, { projectId })
    if (failures-- > 0) throw new Error("Synthetic lost response")
    return result
  })
  const empty = render(<ProjectPage />)
  fireEvent.click(screen.getByRole("button", { name: "Send a sample to yourself" }))
  await waitFor(() => expect(details?.members).toMatchObject([{ developerUserId: "fixture-owner" }]))
  empty.rerender(<ProjectPage />)
  await waitFor(() => expect(screen.getByText("fixture-owner")).toBeTruthy())
  expect(screen.queryByText(/no recipients yet/)).toBeNull()
})
