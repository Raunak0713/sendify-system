"use client"

import { NotificationFeed, type RecipientSessionProvider } from "sendify/client"

const getRecipientSession: RecipientSessionProvider = async () => ({
  recipientSession: "a".repeat(43),
  expiresAt: Date.now() + 60_000,
})

export function FixtureFeed() {
  return (
    <NotificationFeed
      userId="fixture-recipient"
      projectId="fixture-project"
      getRecipientSession={getRecipientSession}
      baseUrl=""
      realtime={false}
    />
  )
}
