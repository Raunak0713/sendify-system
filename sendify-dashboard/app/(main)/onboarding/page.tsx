export const dynamic = "force-dynamic"

import { auth, currentUser } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { redirect } from "next/navigation"
import { Button } from "../../../components/ui/button"
import { api } from "../../../convex/_generated/api"
import { logger } from "../../../lib/logger"

async function setupAccount() {
  const { userId, getToken } = await auth()
  if (!userId) return "/sign-in"

  const user = await currentUser()
  if (!user || user.id !== userId) return "/sign-in"

  const token = await getToken({ template: "convex" })
  if (!token) throw new Error("Account setup token unavailable")

  await fetchMutation(api.owner.createOwner, {
    email: user.emailAddresses[0]?.emailAddress ?? "",
    name: user.firstName ?? "",
    profileImg: user.imageUrl,
  }, { token })

  return "/dashboard/projects"
}

export default async function OnboardingPage() {
  let destination: string
  try {
    destination = await setupAccount()
  } catch {
    logger.warn({ operation: "account_setup", outcome: "unavailable" })
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-4 px-6 text-center bg-[#0d0d0f]">
        <div role="alert">
          <h1 className="text-xl font-semibold text-white">Account setup interrupted</h1>
          <p className="mt-2 text-sm text-[#9A9A9A]">
            We couldn’t finish setting up your account. Try again to continue.
          </p>
        </div>
        <form action="/onboarding" method="get">
          <Button type="submit">Retry account setup</Button>
        </form>
      </main>
    )
  }

  redirect(destination)
}
