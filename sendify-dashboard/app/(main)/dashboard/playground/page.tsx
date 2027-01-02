"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { flushSync } from "react-dom"
import Link from "next/link"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { Button } from "../../../../components/ui/button"
import { Input } from "../../../../components/ui/input"
import { Textarea } from "../../../../components/ui/textarea"
import { sendNotificationSchema } from "../../../../lib/validations"
import { MAX_RECIPIENT_ID_LENGTH } from "../../../../lib/constants"
import { getNotificationBalance } from "../../../../lib/notification-balance"
import { readServiceOrigin } from "../../../../lib/service-origin"
import { Skeleton } from "../../../../components/ui/skeleton"
import { Plus, Rocket, Terminal } from "lucide-react"
import { CreateProjectDialog } from "../../../../components/CreateProjectDialog"
import { RecipientPreview } from "../../../../components/playground/recipient-preview"
import type { Id } from "../../../../convex/_generated/dataModel"

const fields = ["projectId", "content", "buttonText", "buttonUrl", "recipientId"] as const
type Field = (typeof fields)[number]
const unconfirmedSend = "Could not confirm the send. Check the live preview before trying again."

export default function PlaygroundPage() {
  const projects = useQuery(api.project.getAllProjects, {})
  const owner = useQuery(api.owner.checkExisting, {})
  const remaining = owner ? getNotificationBalance(owner).remaining : undefined
  const environment = readServiceOrigin(process.env.NEXT_PUBLIC_CONVEX_URL)

  const [chosenProjectId, setChosenProjectId] = useState("")
  // An account with one project has nothing to choose.
  const projectId: string = chosenProjectId || (projects?.length === 1 ? projects[0]!._id : "")
  const [createOpen, setCreateOpen] = useState(false)
  const focusComposer = useRef(false)
  const createTrigger = useRef<HTMLButtonElement>(null)
  const contentInput = useRef<HTMLTextAreaElement>(null)
  const [content, setContent] = useState("")
  const [buttonText, setButtonText] = useState("")
  const [buttonUrl, setButtonUrl] = useState("")
  const [testUserId, setTestUserId] = useState("test-user-001")
  const [isSending, setIsSending] = useState(false)
  const [accepted, setAccepted] = useState<{ projectId: string; recipientId: string; notificationId: string }>()

  const [showValidation, setShowValidation] = useState(false)
  const [sendError, setSendError] = useState<string>()
  const recipientId = testUserId.trim()
  const selectedProject = projects?.find((project) => project._id === projectId)
  const quotaUnavailable = Boolean(selectedProject) && (remaining === undefined || remaining < 1)
  const acceptedId = accepted?.projectId === projectId && accepted.recipientId === recipientId
    ? accepted.notificationId
    : undefined

  const result = sendNotificationSchema.safeParse({ content, buttonText, buttonUrl })
  const errors: Partial<Record<Field, string>> = {}
  if (!selectedProject) errors.projectId = "Select a project"
  if (!recipientId) errors.recipientId = "Enter a test user ID"
  if (!result.success) {
    for (const field of fields) {
      const issue = result.error.issues.find(({ path }) => path[0] === field)
      if (issue) errors[field] = issue.message
    }
  }

  function fieldProps(field: Field, help = false) {
    const id = `playground-${field}`
    const invalid = showValidation && Boolean(errors[field])
    const description = [invalid && `${id}-error`, help && `${id}-help`].filter(Boolean).join(" ")
    return { id, name: field, "aria-invalid": invalid || undefined, "aria-describedby": description || undefined }
  }

  function fieldError(field: Field) {
    if (!showValidation || !errors[field]) return null
    return <p id={`playground-${field}-error`} className="mt-1 text-sm text-red-300">{errors[field]}</p>
  }

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSending) return

    setSendError(undefined)
    const firstInvalid = fields.find((field) => errors[field])
    if (firstInvalid) {
      const control = event.currentTarget.elements.namedItem(firstInvalid)
      // Attach the error description before focus moves to the invalid control.
      flushSync(() => setShowValidation(true))
      if (control instanceof HTMLElement) control.focus()
      return
    }
    if (!result.success || quotaUnavailable) return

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
      const data = await res.json().catch(() => null)
      if (!res.ok || data?.success !== true || typeof data.notificationId !== "string" || !data.notificationId) {
        const rejected = res.status >= 400 && res.status < 500 && typeof data?.error === "string"
        setSendError(rejected ? data.error : unconfirmedSend)
        return
      }
      setAccepted({ projectId, recipientId, notificationId: data.notificationId })
    } catch {
      setSendError(unconfirmedSend)
    } finally {
      setIsSending(false)
    }
  }

  // After creating the first project here, continue in the composer.
  const createdProjectReady = createOpen === false && chosenProjectId !== "" && selectedProject !== undefined
  useEffect(() => {
    if (!createdProjectReady || !focusComposer.current) return
    focusComposer.current = false
    contentInput.current?.focus()
  }, [createdProjectReady])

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
            Name a project, and you can send a test notification to it from this page.
          </p>
          <Button
            ref={createTrigger}
            type="button"
            onClick={() => setCreateOpen(true)}
            className="h-auto rounded-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] px-6 py-2.5 text-sm font-semibold text-black"
          >
            <Plus size={18} aria-hidden="true" className="mr-1.5" />
            Create a project
          </Button>
          <CreateProjectDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            onCreated={(createdId) => {
              focusComposer.current = true
              setChosenProjectId(createdId)
            }}
            restoreFocus={() => createTrigger.current?.focus()}
          />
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
          <p className="text-[#9A9A9A] mt-1">Send a test notification and check when the selected recipient preview receives it.</p>
          <p className="mt-3 break-words text-sm text-[#9A9A9A]">
            Environment <strong className="font-medium text-white">{environment ? new URL(environment).host : "Current dashboard"}</strong>
            {selectedProject && (
              <> <span aria-hidden="true">·</span> Project <strong className="font-medium text-white">{selectedProject.name}</strong></>
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* ─── Form ─────────────────────────────── */}
          <div className="space-y-6 animate-fade-in-up delay-100">
            <form noValidate onSubmit={handleSend} className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06]">
              <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-5 flex items-center gap-2">
                <Rocket size={15} className="text-[#FFA500]" />
                Compose Notification
              </h2>

              <div className="space-y-4">
                {/* Project selector */}
                <div>
                  <label htmlFor="playground-projectId" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Project
                  </label>
                  <select
                    {...fieldProps("projectId")}
                    required
                    value={projectId}
                    onChange={(e) => setChosenProjectId(e.target.value)}
                    className="w-full bg-[#0F0F11] border border-white/10 text-white rounded-xl h-11 px-3 text-sm aria-invalid:border-destructive"
                  >
                    <option value="" disabled>Select a project</option>
                    {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                  </select>
                  {fieldError("projectId")}
                </div>

                {/* Content */}
                <div>
                  <label htmlFor="playground-content" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Content
                  </label>
                  <Textarea
                    {...fieldProps("content", true)}
                    ref={contentInput}
                    required
                    value={content}
                    onChange={(e) => setContent(e.target.value.slice(0, 280))}
                    placeholder="Type your notification message..."
                    maxLength={280}
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl min-h-[80px] resize-none"
                  />
                  <p id="playground-content-help" className="mt-1 text-xs text-[#9A9A9A]">
                    {content.length} of 280 characters
                  </p>
                  {fieldError("content")}
                </div>

                {/* Button text */}
                <div>
                  <label htmlFor="playground-buttonText" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Button text (optional)
                  </label>
                  <Input
                    {...fieldProps("buttonText")}
                    value={buttonText}
                    onChange={(e) => setButtonText(e.target.value)}
                    placeholder="e.g. View Details"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                  {fieldError("buttonText")}
                </div>

                {/* Button URL */}
                <div>
                  <label htmlFor="playground-buttonUrl" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Button URL (optional)
                  </label>
                  <Input
                    {...fieldProps("buttonUrl", true)}
                    type="url"
                    value={buttonUrl}
                    onChange={(e) => setButtonUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                  <p id="playground-buttonUrl-help" className="mt-1 text-xs text-[#9A9A9A]">
                    If you add button text, enter a full HTTP or HTTPS link.
                  </p>
                  {fieldError("buttonUrl")}
                </div>

                {/* Test user ID */}
                <div>
                  <label htmlFor="playground-recipientId" className="text-sm text-[#9A9A9A] block mb-1.5">
                    Test user ID
                  </label>
                  <Input
                    {...fieldProps("recipientId", true)}
                    required
                    maxLength={MAX_RECIPIENT_ID_LENGTH}
                    value={testUserId}
                    onChange={(e) => setTestUserId(e.target.value)}
                    placeholder="developer-user-id"
                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11"
                  />
                  <p id="playground-recipientId-help" className="text-xs text-[#9A9A9A]/60 mt-1">
                    The live preview uses this recipient ID.
                  </p>
                  {fieldError("recipientId")}
                </div>
              </div>

              <div className="mt-6 space-y-1 text-sm text-[#9A9A9A]">
                <p id="playground-send-cost">If accepted, this test uses one notification from your account quota.</p>
                <p id="playground-quota-balance" role="status">
                  {remaining !== undefined ? `Remaining account quota: ${remaining.toLocaleString()}.`
                    : owner === undefined ? "Checking account quota…"
                    : "Account quota is unavailable. Reload to try again."}
                </p>
                {remaining === 0 && <Link href="/dashboard/billing" className="inline-block text-[#FFA500] underline">View Billing</Link>}
              </div>
              <Button
                type="submit"
                disabled={isSending || quotaUnavailable}
                aria-describedby="playground-send-cost playground-quota-balance"
                className="mt-4 w-full bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold rounded-full h-11 hover:shadow-[#FF4D00]/25 disabled:opacity-50"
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
              {sendError && <p role="alert" className="mt-3 text-sm text-red-300">{sendError}</p>}
            </form>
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
                  <RecipientPreview
                    key={JSON.stringify([projectId, recipientId])}
                    projectId={projectId as Id<"projects">}
                    recipientId={recipientId}
                    acceptedId={acceptedId}
                    socketUrl={process.env.NEXT_PUBLIC_SOCKET_SERVER_URL}
                  />
                ) : (
                  <p className="text-sm text-[#9A9A9A]">
                    {projectId ? "Enter a test user ID to preview notifications." : "Select a project to preview notifications."}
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
