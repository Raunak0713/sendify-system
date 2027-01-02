"use client";

import { NotificationFeed, type RecipientSessionProvider } from "sendify/client";

const getRecipientSession: RecipientSessionProvider = async () => {
  const response = await fetch("/api/session", { method: "POST", cache: "no-store" });
  return response.ok ? response.json() : null;
};

export function Inbox({ projectId, userId, origin }: { projectId: string; userId: string; origin: string }) {
  return (
    <NotificationFeed
      projectId={projectId}
      userId={userId}
      getRecipientSession={getRecipientSession}
      baseUrl={origin}
      socketUrl={origin}
      align="end"
    />
  );
}
