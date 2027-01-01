"use client"

import { useState } from "react"
import { NotificationFeed, type RecipientSessionProvider } from "sendify/client"

const getRecipientSession: RecipientSessionProvider = async () => ({
  recipientSession: "a".repeat(43),
  expiresAt: Date.now() + 60_000,
})

export function Feed() {
  const [mounted, setMounted] = useState(true)
  const [theme, setTheme] = useState<"light" | "dark">("dark")
  const [submissions, setSubmissions] = useState(0)

  return (
    <form
      aria-label="Host form"
      onSubmit={(event) => {
        event.preventDefault()
        setSubmissions((count) => count + 1)
      }}
    >
      <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
        Switch to {theme === "dark" ? "light" : "dark"} theme
      </button>
      <div style={{ overflow: "hidden", transform: "translateZ(0)", width: 64, padding: 4 }}>
        {mounted && (
          <NotificationFeed
            userId="fixture-recipient"
            projectId="fixture-project"
            getRecipientSession={getRecipientSession}
            baseUrl=""
            realtime={false}
            theme={theme}
          />
        )}
      </div>
      <button type="submit">Submit host form</button>
      <output aria-label="Host submissions">{submissions}</output>
      <div>
        <button type="button" onClick={() => setMounted(!mounted)}>
          {mounted ? "Unmount feed" : "Mount feed"}
        </button>
      </div>
    </form>
  )
}
