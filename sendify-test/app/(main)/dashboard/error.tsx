"use client";

import { RetryError } from "@/components/RetryError";

export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <RetryError
      title="This page could not load"
      message="Your projects and notifications are unchanged."
      reset={reset}
      back={{ href: "/dashboard/projects", label: "Back to projects" }}
    />
  );
}
