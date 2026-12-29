"use client"

import { useState } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { Button } from "../../../../components/ui/button"
import { Input } from "../../../../components/ui/input"
import { Textarea } from "../../../../components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../../components/ui/select"
import { toast } from "sonner"
import { toastStyles } from "../../../../lib/toast"
import { sendNotificationSchema } from "../../../../lib/validations"
import { Skeleton } from "../../../../components/ui/skeleton"
import { Bell, Rocket, Terminal, ArrowRight } from "lucide-react"
import type { Id } from "../../../../convex/_generated/dataModel"

export default function PlaygroundPage() {
  const projects = useQuery(api.project.getAllProjects, {})

  const [projectId, setProjectId] = useState("")
  const [content, setContent] = useState("")
  const [buttonText, setButtonText] = useState("")
  const [buttonUrl, setButtonUrl] = useState("")
  const [testUserId, setTestUserId] = useState("test-user-001")
  const [isSending, setIsSending] = useState(false)
  const [sentCount, setSentCount] = useState(0)

  const selectedProjectName = projects?.find((p) => p._id === projectId)?.name
  const recipientId = testUserId.trim()
  const preview = useQuery(api.notification.getPlaygroundNotifications, projectId && recipientId
    ? { projectId: projectId as Id<"projects">, developerUserId: recipientId }
    : "skip"
  )

  const handleSend = async () => {
    if (!projectId) {
      toast.error("Select a project first", toastStyles.error)
      return
    }

    if (!recipientId) return

    const result = sendNotificationSchema.safeParse({ content, buttonText, buttonUrl })
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "Invalid input", toastStyles.error)
      return
    }

    setIsSending(true)
    try {
      const res = await fetch("/api/v1/send-notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userIds: [recipientId],
          content: result.data.content,
          buttonText: result.data.buttonText || undefined,
          buttonUrl: result.data.buttonUrl || undefined,
          projectId,
        }),
      })
      const data = await res.json()
      if (!data.success) throw new Error(data.error || "Failed to send")
      setSentCount((c) => c + 1)
      toast.success("Test notification sent! 🚀", toastStyles.success)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send", toastStyles.error)
    } finally {
      setIsSending(false)
    }
  }

  // ── Loading state ────────────────────────────────

  if (projects === undefined) {
    return (
      <div className="p-6 lg:p-8">
        <Skeleton className="h-9 w-48 rounded-lg bg-white/5 mb-6" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="space-y-6">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-12 rounded-xl bg-white/5" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-2xl bg-white/5" />
        </div>
      </div>
    )
  }

  // ── Empty state ──────────────────────────────────

  if (projects.length === 0) {
    return (
      <div className="p-6 lg:p-8">
        <div className="max-w-3xl mx-auto text-center py-24">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mx-auto mb-6">
            <Terminal className="w-8 h-8 text-[#FFA500]" />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Create a project first</h2>
          <p className="text-[#9A9A9A] text-sm mb-8 max-w-sm mx-auto">
            You need a project before you can test notifications in the playground.
          </p>
          <Link
            href="/dashboard/projects"
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold text-sm"
          >
            Go to Projects <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    )
  }

  // ── Render ───────────────────────────────────────

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="animate-fade-in mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-white">
            Playground
          </h1>
          <p className="text-[#9A9A9A] mt-1">Send test notifications and see them appear live in the feed</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* ─── Form ─────────────────────────────── */}
          <div className="space-y-6 animate-fade-in-up delay-100">
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06]">
              <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-5 flex items-center gap-2">
                <Rocket size={15} className="text-[#FFA500]" />
                Compose Notification
              </h2>

              <div className="space-y-4">
                {/* Project selector */}
                <div>
                  <label className="text-sm text-[#9A9A9A] block mb-1.5">Project</label>
                  <Select value={projectId} onValueChange={setProjectId}>
                    <SelectTrigger className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11">
                      {selectedProjectName || <SelectValue placeholder="Select a project" />}
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1D] border border-white/10 rounded-xl">
                      {projects.map((p) => (
                        <SelectItem key={p._id} value={p._id} className="text-white focus:bg-white/5">
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Content */}
                <div>
                  <label className="text-sm text-[#9A9A9A] block mb-1.5">
                    Content
                    <span className="ml-2 text-[#9A9A9A]/60">{content.length}/280</span>
                  </label>
                  <Textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value.slice(0, 280))}
                    placeholder="Type your notification message..."
                    maxLength={280}
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl min-h-[80px] resize-none"
                  />
                </div>

                {/* Button text */}
                <div>
                  <label className="text-sm text-[#9A9A9A] block mb-1.5">Button text (optional)</label>
                  <Input
                    value={buttonText}
                    onChange={(e) => setButtonText(e.target.value)}
                    placeholder="e.g. View Details"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                </div>

                {/* Button URL */}
                <div>
                  <label className="text-sm text-[#9A9A9A] block mb-1.5">Button URL (optional)</label>
                  <Input
                    value={buttonUrl}
                    onChange={(e) => setButtonUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                </div>

                {/* Test user ID */}
                <div>
                  <label htmlFor="playground-recipient" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Test user ID
                  </label>
                  <Input
                    id="playground-recipient"
                    aria-describedby="playground-recipient-help"
                    maxLength={256}
                    value={testUserId}
                    onChange={(e) => setTestUserId(e.target.value)}
                    placeholder="developer-user-id"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                  <p id="playground-recipient-help" className="text-xs text-[#9A9A9A]/60 mt-1">
                    {recipientId ? "The live preview uses this recipient ID." : "Enter a test user ID to send and preview notifications."}
                  </p>
                </div>
              </div>

              <Button
                onClick={handleSend}
                disabled={isSending || !projectId || !recipientId || !content.trim()}
                className="mt-6 w-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold rounded-full h-11 hover:shadow-[#FF4D00]/25 disabled:opacity-50"
              >
                {isSending ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    Sending...
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <Rocket size={16} />
                    Send Test Notification
                  </span>
                )}
              </Button>
            </div>
          </div>

          {/* ─── Live Preview ─────────────────────── */}
          <div className="animate-fade-in-up delay-200">
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06] h-full flex flex-col overflow-visible">
              <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-5 flex items-center gap-2">
                <Rocket size={15} className="text-[#EAB308]" />
                Live Feed
              </h2>

              <div className="flex-1 flex flex-col items-center pt-8 overflow-visible">
                {projectId && recipientId ? (
                  <details className="w-full max-w-sm rounded-xl border border-white/10 p-4">
                    <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                      <Bell size={16} aria-hidden="true" />
                      Notifications for {recipientId}
                    </summary>
                    {preview === undefined ? (
                      <p className="mt-4 text-sm text-[#9A9A9A]">Loading notifications…</p>
                    ) : preview.length === 0 ? (
                      <p className="mt-4 text-sm text-[#9A9A9A]">No notifications yet.</p>
                    ) : (
                      <ul className="mt-4 space-y-3">
                        {preview.map((item) => <li key={item._id} className="break-words text-sm">{item.content}</li>)}
                      </ul>
                    )}
                  </details>
                ) : (
                  <p className="text-sm text-[#9A9A9A]">
                    {projectId ? "Enter a test user ID to preview notifications." : "Select a project to preview notifications."}
                  </p>
                )}
                {sentCount > 0 && (
                  <p className="text-xs text-[#9A9A9A]/60 mt-2 text-center">
                    {sentCount} test notification{sentCount !== 1 ? "s" : ""} sent
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
