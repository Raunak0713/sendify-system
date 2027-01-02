export const dynamic = "force-dynamic"

import { auth, currentUser } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { redirect } from "next/navigation"
import { TriangleAlert } from "lucide-react"
import { MessagePage } from "../../../components/MessagePage"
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
      <main>
        <MessagePage
          role="alert"
          title="Account setup interrupted"
          description="We couldn’t finish setting up your account. Try again to continue."
          icon={<TriangleAlert />}
          action={(
            <form action="/onboarding" method="get">
              <Button type="submit" size="lg">Retry account setup</Button>
            </form>
          )}
        />
      </main>
    )
  }

  redirect(destination)
}
