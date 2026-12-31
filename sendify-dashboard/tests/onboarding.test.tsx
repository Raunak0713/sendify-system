/// <reference types="vite/client" />

import { fireEvent, render, screen } from "@testing-library/react"
import { auth, currentUser } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { redirect } from "next/navigation"
import { beforeEach, expect, it, vi } from "vitest"
import OnboardingLoading from "../app/(main)/onboarding/loading"
import OnboardingPage from "../app/(main)/onboarding/page"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), currentUser: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const subject = "verified-onboarding-owner"
const token = "fixture-convex-token"

function setSession(userId: string | null, sessionToken: string | null = token) {
  vi.mocked(auth).mockResolvedValue({
    userId,
    getToken: async () => userId ? sessionToken : null,
  } as Awaited<ReturnType<typeof auth>>)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(redirect).mockImplementation((url) => {
    throw new Error(`redirect:${url}`)
  })
})

it("redirects signed-out and mismatched Clerk subjects to sign-in without provisioning", async () => {
  setSession(null)
  await expect(OnboardingPage()).rejects.toThrow("redirect:/sign-in")
  expect(currentUser).not.toHaveBeenCalled()

  setSession(subject)
  vi.mocked(currentUser).mockResolvedValue({ id: "different-subject" } as unknown as Awaited<ReturnType<typeof currentUser>>)
  await expect(OnboardingPage()).rejects.toThrow("redirect:/sign-in")
  expect(fetchMutation).not.toHaveBeenCalled()
})

it("offers retry when the signed-in session cannot obtain a token", async () => {
  setSession(subject, null)
  vi.mocked(currentUser).mockResolvedValue({ id: subject } as unknown as Awaited<ReturnType<typeof currentUser>>)
  render(await OnboardingPage())
  expect(screen.getByRole("alert")).toHaveTextContent("Account setup interrupted")
  expect(screen.getByRole("button", { name: "Retry account setup" })).toBeEnabled()
  expect(fetchMutation).not.toHaveBeenCalled()
  expect(redirect).not.toHaveBeenCalled()
})

it("provisions through one authenticated mutation and recovers a lost response with the same owner and quota", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject })
  setSession(subject)
  vi.mocked(currentUser).mockResolvedValue({
    id: subject,
    firstName: null,
    emailAddresses: [],
    imageUrl: "",
  } as unknown as Awaited<ReturnType<typeof currentUser>>)

  const delayedResponse = Promise.withResolvers<void>()
  vi.mocked(fetchMutation)
    .mockImplementation(async (reference, args = {}, options?: { token?: string }) => {
      expect(options).toEqual({ token })
      return owner.mutation(reference, args)
    })
    .mockImplementationOnce(async (reference, args = {}, options?: { token?: string }) => {
      expect(options).toEqual({ token })
      await owner.mutation(reference, args)
      await delayedResponse.promise
      throw new Error("fixture response lost")
    })

  const pendingPage = OnboardingPage()
  const page = render(<OnboardingLoading />)
  expect(screen.getByRole("status", { name: "Account setup" })).toHaveTextContent("Setting up your account")
  delayedResponse.resolve()
  page.rerender(await pendingPage)
  expect(screen.queryByRole("status")).not.toBeInTheDocument()
  expect(screen.getByRole("alert")).toHaveTextContent("Account setup interrupted")
  expect(screen.queryByText("fixture response lost")).not.toBeInTheDocument()
  const retry = screen.getByRole<HTMLButtonElement>("button", { name: "Retry account setup" })
  const action = vi.fn((event: SubmitEvent) => event.preventDefault())
  const form = retry.form!
  expect(form).toHaveAttribute("action", "/onboarding")
  expect(form).toHaveAttribute("method", "get")
  form.addEventListener("submit", action)
  fireEvent.click(retry)
  expect(action).toHaveBeenCalledOnce()
  expect(redirect).not.toHaveBeenCalled()
  const account = await owner.query(api.owner.checkExisting, {})
  expect(account).toMatchObject({
    maxProjects: 3, totalCredits: 5, remainingCredits: 5, notificationSent: 0,
  })

  await expect(OnboardingPage()).rejects.toThrow("redirect:/dashboard/projects")
  await expect(OnboardingPage()).rejects.toThrow("redirect:/dashboard/projects")
  expect(fetchMutation).toHaveBeenCalledTimes(3)
  await expect(owner.query(api.owner.checkExisting, {})).resolves.toEqual(account)
  const stored = await backend.run(({ db }) => db.query("owners").collect())
  expect(stored).toHaveLength(1)
  expect(stored[0]).toMatchObject({ clerkId: subject, name: "", email: "", totalNotifications: 500 })
})
