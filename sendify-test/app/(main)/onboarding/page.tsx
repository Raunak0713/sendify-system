export const dynamic = "force-dynamic";

import { api } from "@/convex/_generated/api";
import { getDemoConvexUrl } from "@/lib/demo-convex-url";
import { auth } from "@clerk/nextjs/server";
import { fetchMutation } from "convex/nextjs";
import { redirect } from "next/navigation";

const OnboardingPage = async () => {
  const session = await auth();
  if (!session.userId) return session.redirectToSignIn();

  const token = await session.getToken({ template: "convex" });
  if (!token) throw new Error("Could not verify the onboarding session.");

  await fetchMutation(api.owner.createOwner, {}, { token, url: getDemoConvexUrl() });

  redirect("/dashboard/projects");
};

export default OnboardingPage;
