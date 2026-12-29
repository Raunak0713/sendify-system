import { auth } from "@clerk/nextjs/server"

export async function getDashboardConvexSession() {
  const { userId, getToken } = await auth()
  if (!userId) return null

  const token = await getToken({ template: "convex" })
  return token ? { userId, token } : null
}
