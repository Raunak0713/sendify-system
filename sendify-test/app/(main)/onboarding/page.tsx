export const dynamic = "force-dynamic";

import { api } from "@/convex/_generated/api";
import { auth, currentUser } from "@clerk/nextjs/server";
import { fetchMutation } from "convex/nextjs";
import { redirect } from "next/navigation";

const OnboardingPage = async () => {
  const session = await auth();
  if (!session.userId) return session.redirectToSignIn();

  const user = await currentUser();
  const token = await session.getToken({ template: "convex" });
  if (!user || !token) throw new Error("Could not verify the onboarding session.");

  await fetchMutation(api.owner.createOwner, {
    email: user.primaryEmailAddress?.emailAddress ?? "",
    name: user.firstName ?? "",
    profileImg: user.imageUrl,
  }, { token });

  redirect("/dashboard/projects");
};

export default OnboardingPage;
