// @vitest-environment node
/// <reference types="vite/client" />

import { auth, currentUser } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { convexTest } from "convex-test"
import { redirect } from "next/navigation"
import { beforeEach, expect, it, vi } from "vitest"
import OnboardingPage from "../app/(main)/onboarding/page"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), currentUser: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const subject = "verified-onboarding-owner"
const token = "fixture-convex-token"

function setSession(userId: string | null) {
  vi.mocked(auth).mockResolvedValue({
    userId,
    getToken: async () => userId ? token : null,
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

  vi.mocked(fetchMutation)
    .mockImplementation(async (reference, args = {}, options?: { token?: string }) => {
      expect(options).toEqual({ token })
      return owner.mutation(reference, args)
    })
    .mockImplementationOnce(async (reference, args = {}, options?: { token?: string }) => {
      expect(options).toEqual({ token })
      await owner.mutation(reference, args)
      throw new Error("fixture response lost")
    })

  await expect(OnboardingPage()).rejects.toThrow("fixture response lost")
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
