"use client"

import { useRef, useState, type Ref } from "react"
import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { getProjectSetupRecipient } from "../lib/project-setup-recipient"
import { notificationApi } from "../services/notification-service"
import { Button } from "./ui/button"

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
      if (!result?.notificationId) throw new Error("Could not confirm test acceptance. Retry the same test.")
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
    <div className="grid gap-6 rounded-2xl border border-white/5 bg-[#1A1A1D]/80 p-6 lg:grid-cols-2">
      <section aria-labelledby="project-test-heading">
        <h2 ref={headingRef} id="project-test-heading" tabIndex={-1} className="text-lg font-semibold text-white">
          Send a test notification
        </h2>
        <p className="mt-2 text-sm text-[#9A9A9A]">
          Use your project credentials above for your server integration. You can test from the dashboard with your current session.
        </p>
        <p className="mt-2 text-sm text-[#9A9A9A]">
          This sends to the project&apos;s synthetic recipient and uses one notification from your allocation.
        </p>
        <Button
          type="button"
          onClick={sendTest}
          disabled={isSending}
          className="mt-4 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] font-semibold text-black"
        >
          {isSending ? "Sending test…" : "Send test notification"}
        </Button>
        {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        <p role="status" className="mt-3 text-sm text-white">
          {acceptedId && (confirmed ? "Test notification appeared in the preview." : "Test accepted. Waiting for it to appear in the preview…")}
        </p>
      </section>

      <section aria-labelledby="project-test-preview-heading">
        <h2 id="project-test-preview-heading" className="text-lg font-semibold text-white">Test inbox preview</h2>
        <p className="mt-2 break-all text-sm text-[#9A9A9A]">Recipient {developerUserId}</p>
        {preview === undefined ? (
          <p className="mt-4 text-sm text-[#9A9A9A]">Loading the test inbox…</p>
        ) : preview.length === 0 ? (
          <p className="mt-4 text-sm text-[#9A9A9A]">No test notifications yet.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {preview.map((item) => (
              <li key={item._id} className="break-words rounded-xl bg-[#0F0F11] p-3 text-sm text-white">
                {item.content}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
