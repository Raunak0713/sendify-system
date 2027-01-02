"use client"

import { useRef, useState, type Ref } from "react"
import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { getProjectSetupRecipient } from "../lib/project-setup-recipient"
import { notificationApi } from "../services/notification-service"
import { Button } from "./ui/button"
import { Card, CardTitle } from "./ui/card"

const TEST_CONTENT = "Your Sendify test notification arrived."

export function ProjectSetup({ projectId, headingRef }: {
  projectId: Id<"projects">;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const developerUserId = getProjectSetupRecipient(projectId)
  const preview = useQuery(api.notification.getPlaygroundNotifications, { projectId, developerUserId })
  const [isSending, setIsSending] = useState(false)
  const [acceptedId, setAcceptedId] = useState<string>()
  const [error, setError] = useState<string>()
  const pending = useRef(false)
  const intentKey = useRef<string | null>(null)

  async function sendTest() {
    if (pending.current) return
    pending.current = true
    setIsSending(true)
    setAcceptedId(undefined)
    setError(undefined)
    try {
      intentKey.current ??= crypto.randomUUID()
      const result = await notificationApi.send(
        { projectId, userIds: [developerUserId], content: TEST_CONTENT },
        intentKey.current,
      )
      setAcceptedId(result.notificationId)
      intentKey.current = null
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not send the test notification.")
    } finally {
      pending.current = false
      setIsSending(false)
    }
  }

  const confirmed = preview?.some((item) => item._id === acceptedId)

  return (
    <Card className="grid overflow-hidden lg:grid-cols-2">
      <section aria-labelledby="project-test-heading" className="p-6 sm:p-7">
        <CardTitle ref={headingRef} id="project-test-heading" tabIndex={-1}>Send a test notification</CardTitle>
        <p className="mt-3 text-lg">
          This sends to the project&apos;s own test recipient, and uses one notification from your allocation.
        </p>
        <Button type="button" onClick={sendTest} disabled={isSending} className="mt-5 h-12 text-lg">
          {isSending ? "Sending test…" : "Send test notification"}
        </Button>
        {error && <p role="alert" className="mt-4 font-semibold text-danger">{error}</p>}
        <p role="status" className="not-empty:mt-4 font-semibold">
          {acceptedId && (confirmed ? "Test notification appeared in the preview." : "Test accepted. Waiting for it to appear in the preview…")}
        </p>
      </section>

      <section aria-labelledby="project-test-preview-heading" className="border-t-2 bg-sky p-6 sm:p-7 lg:border-t-0 lg:border-l-2">
        <CardTitle id="project-test-preview-heading">Test inbox</CardTitle>
        <p className="mt-3 break-all">Recipient <code className="font-mono">{developerUserId}</code></p>
        {preview === undefined ? (
          <p className="mt-5 text-lg">Loading the test inbox…</p>
        ) : preview.length === 0 ? (
          <p className="mt-5 rounded-box border-2 border-dashed px-5 py-4 text-lg">No test notifications yet.</p>
        ) : (
          <ul className="mt-5 overflow-hidden rounded-box border-2 bg-cream">
            {preview.map((item) => (
              <li key={item._id} className="px-5 py-3.5 font-semibold wrap-anywhere first:bg-mint not-first:border-t-[1.5px]">
                {item.content}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  )
}
