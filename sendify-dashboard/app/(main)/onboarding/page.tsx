export const dynamic = "force-dynamic"

import { api } from "../../../convex/_generated/api"
import { currentUser } from "@clerk/nextjs/server"
import { fetchMutation } from "convex/nextjs"
import { redirect } from "next/navigation"
import { getDashboardConvexSession } from "../../../lib/convex-auth"

export default async function OnboardingPage() {
  const session = await getDashboardConvexSession()
  if (!session) redirect("/sign-in")

  const user = await currentUser()
  if (!user || user.id !== session.userId) redirect("/sign-in")

  await fetchMutation(api.owner.createOwner, {
    email: user.emailAddresses[0]?.emailAddress ?? "",
    name: user.firstName ?? "",
    profileImg: user.imageUrl,
  }, { token: session.token })

  redirect("/dashboard/projects")
}
