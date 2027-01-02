"use client"

import { useState } from "react"
import { NotificationFeed, type NotificationFeedMessages, type NotificationFeedProps, type RecipientSessionProvider } from "sendify/client"

const getRecipientSession: RecipientSessionProvider = async () => ({
  recipientSession: "a".repeat(43),
  expiresAt: Date.now() + 60_000,
})

const arabicPlurals = new Intl.PluralRules("ar")
const arabicNouns: Record<Intl.LDMLPluralRule, string> = {
  zero: "إشعار", one: "إشعار", two: "إشعاران", few: "إشعارات", many: "إشعارًا", other: "إشعار",
}
const arabicMessages: Partial<NotificationFeedMessages> = {
  title: "الإشعارات",
  bell: (count) => `الإشعارات (${count} ${arabicNouns[arabicPlurals.select(count)]})`,
  dismiss: ({ content }) => `إخفاء الإشعار: ${content}`,
  openAction: ({ label, content }) => `${label}: ${content} (يفتح في علامة تبويب جديدة)`,
}

// A host wrapper types its own props from the public type.
function AppFeed(props: Omit<NotificationFeedProps, "getRecipientSession" | "baseUrl" | "realtime">) {
  return <NotificationFeed {...props} getRecipientSession={getRecipientSession} baseUrl="" realtime={false} />
}

export function Feed() {
  const [mounted, setMounted] = useState(true)
  const [theme, setTheme] = useState<"light" | "dark">("dark")
  const [arabic, setArabic] = useState(false)
  const [submissions, setSubmissions] = useState(0)

  return (
    <form
      aria-label="Host form"
      dir={arabic ? "rtl" : "ltr"}
      onSubmit={(event) => {
        event.preventDefault()
        setSubmissions((count) => count + 1)
      }}
    >
      <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
        Switch to {theme === "dark" ? "light" : "dark"} theme
      </button>
      <button type="button" onClick={() => setArabic(true)}>Switch to Arabic</button>
      <div style={{ overflow: "hidden", transform: "translateZ(0)", width: 64, padding: 4 }}>
        {mounted && (
          <AppFeed
            userId="fixture-recipient"
            projectId="fixture-project"
            theme={theme}
            messages={arabic ? arabicMessages : undefined}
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
