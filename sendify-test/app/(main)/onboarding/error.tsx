"use client";

import { RetryError } from "@/components/RetryError";

export default function OnboardingError({ reset }: { reset: () => void }) {
  return (
    <RetryError
      title="Your demo account isn't ready yet"
      message="Setup could not finish. Trying again is safe and won't create a second account. If it keeps failing, check the Clerk and Convex settings in the README."
      reset={reset}
      back={{ href: "/sign-in", label: "Sign in again" }}
    />
  );
}
