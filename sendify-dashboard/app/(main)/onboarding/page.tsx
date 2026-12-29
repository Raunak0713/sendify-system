export const dynamic = "force-dynamic"

import { api } from "../../../convex/_generated/api"
import { currentUser } from "@clerk/nextjs/server"
import { fetchMutation, fetchQuery } from "convex/nextjs"
import { redirect } from "next/navigation"

export default async function OnboardingPage() {
  const user = await currentUser()
  if (!user) redirect("/sign-in")

  const existingUser = await fetchQuery(api.owner.checkExisting, {
    clerkId: user.id,
  })

  if (!existingUser) {
    await fetchMutation(api.owner.createOwner, {
      clerkId: user.id,
      email: user.emailAddresses[0]?.emailAddress ?? "",
      name: user.firstName || "",
      profileImg: user.imageUrl,
    })
  }

  redirect("/dashboard/projects")
}
