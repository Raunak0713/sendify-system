import { auth } from "@clerk/nextjs/server";

export async function getConvexSessionToken(expectedSubject?: string) {
  const { userId, getToken } = await auth();
  if (!userId || (expectedSubject !== undefined && userId !== expectedSubject)) return null;
  return getToken({ template: "convex" });
}
