import { auth } from "@clerk/nextjs/server";

export async function getConvexSessionToken() {
  const { userId, getToken } = await auth();
  return userId ? getToken({ template: "convex" }) : null;
}
