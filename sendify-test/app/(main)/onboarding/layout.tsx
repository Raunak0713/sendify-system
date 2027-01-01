import { auth } from "@clerk/nextjs/server";

// Redirect here, outside the loading boundary, so a signed-out visit gets a real HTTP redirect.
export default async function OnboardingLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session.userId) return session.redirectToSignIn();
  return children;
}
