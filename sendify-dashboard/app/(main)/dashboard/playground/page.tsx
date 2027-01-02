"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { flushSync } from "react-dom"
import Link from "next/link"
import { useQuery } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import { Button } from "../../../../components/ui/button"
import { controlClass, Input } from "../../../../components/ui/input"
import { Textarea } from "../../../../components/ui/textarea"
import { sendNotificationSchema } from "../../../../lib/validations"
import { MAX_RECIPIENT_ID_LENGTH } from "../../../../lib/constants"
import { getNotificationBalance } from "../../../../lib/notification-balance"
import { readServiceOrigin } from "../../../../lib/service-origin"
import { Skeleton } from "../../../../components/ui/skeleton"
import { ChevronDown, LoaderCircle, Play, Plus } from "lucide-react"
import { EmptyState } from "../../../../components/EmptyState"
import { PageBody, PageHeader } from "../../../../components/PageHeader"
import { Badge } from "../../../../components/ui/badge"
import { Card, CardTitle } from "../../../../components/ui/card"
import { FieldError, FieldLabel } from "../../../../components/ui/field"
import { cn } from "../../../../lib/utils"
import { CreateProjectDialog } from "../../../../components/CreateProjectDialog"
import { PreviewCard, RecipientPreview, type SentNotification } from "../../../../components/playground/recipient-preview"
import type { Id } from "../../../../convex/_generated/dataModel"

// In the order that they appear, so the first invalid field takes focus.
const fields = ["projectId", "recipientId", "content", "buttonText", "buttonUrl"] as const
const formId = "playground-form"
type Field = (typeof fields)[number]
const unconfirmedSend = "Could not confirm the send. Check the live preview before trying again."

const columns = "grid gap-7 lg:grid-cols-2"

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
  const [accepted, setAccepted] = useState<{ projectId: string; recipientId: string; notification: SentNotification }>()

  const [showValidation, setShowValidation] = useState(false)
  const [sendError, setSendError] = useState<string>()
  const recipientId = testUserId.trim()
  const selectedProject = projects?.find((project) => project._id === projectId)
  const quotaUnavailable = Boolean(selectedProject) && (remaining === undefined || remaining < 1)
  const sent = accepted?.projectId === projectId && accepted.recipientId === recipientId
    ? accepted.notification
    : undefined

  const result = sendNotificationSchema.safeParse({ content, buttonText, buttonUrl })
  const errors: Partial<Record<Field, string>> = {}
  if (!selectedProject) errors.projectId = "Select a project"
  if (!recipientId) errors.recipientId = "Enter a recipient"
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
    return <FieldError id={`playground-${field}-error`}>{errors[field]}</FieldError>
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
      setAccepted({
        projectId,
        recipientId,
        notification: {
          id: data.notificationId,
          content: result.data.content,
          buttonText: result.data.buttonText || undefined,
          buttonUrl: result.data.buttonUrl || undefined,
          acceptedAt: Date.now(),
        },
      })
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

  const header = (
    <PageHeader
      title="Playground"
      badge={environment && (
        <Badge tone="peach" outlined className="break-all"><span className="sr-only">Environment </span>{new URL(environment).host}</Badge>
      )}
    />
  )

  if (projects === undefined) {
    return (
      <PageBody>
        {header}
        <p role="status" className="sr-only">Loading the playground…</p>
        <div className={columns}><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
        <div className={columns}><Skeleton className="h-112" /><Skeleton className="h-112" /></div>
      </PageBody>
    )
  }

  if (projects.length === 0) {
    return (
      <PageBody>
        {header}
        <Card>
          <EmptyState
            icon={Play}
            title="Create a project first"
            description="Name a project, and you can send a test notification to it from this page."
            action={(
              <Button ref={createTrigger} type="button" size="lg" onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" />Create a project
              </Button>
            )}
          />
        </Card>
        <CreateProjectDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={(createdId) => {
            focusComposer.current = true
            setChosenProjectId(createdId)
          }}
          restoreFocus={() => createTrigger.current?.focus()}
        />
      </PageBody>
    )
  }

  return (
    <PageBody>
      {header}

      <div className={columns}>
        <div className="min-w-0">
          <FieldLabel htmlFor="playground-projectId">Project</FieldLabel>
          <div className="relative">
            <select
              {...fieldProps("projectId")}
              form={formId}
              required
              value={projectId}
              onChange={(e) => setChosenProjectId(e.target.value)}
              className={cn(controlClass, "h-13 appearance-none truncate pr-12 text-lg")}
            >
              <option value="" disabled>Select a project</option>
              {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 size-6 -translate-y-1/2" />
          </div>
          {fieldError("projectId")}
        </div>
        <div className="min-w-0">
          <FieldLabel htmlFor="playground-recipientId">Recipient</FieldLabel>
          <Input
            {...fieldProps("recipientId", true)}
            form={formId}
            required
            maxLength={MAX_RECIPIENT_ID_LENGTH}
            value={testUserId}
            onChange={(e) => setTestUserId(e.target.value)}
            placeholder="test-user-001"
            className="h-13 text-lg"
          />
          <p id="playground-recipientId-help" className="mt-1.5 text-[0.9375rem] text-soft">
            Any user ID from your app. The live preview listens for it.
          </p>
          {fieldError("recipientId")}
        </div>
      </div>

      <div className={cn(columns, "items-start")}>
        <Card raised tone="cream" className="p-6 sm:p-7">
          <form id={formId} noValidate onSubmit={handleSend} className="space-y-5">
            <CardTitle>Compose</CardTitle>
            <div>
              <FieldLabel htmlFor="playground-content">Message</FieldLabel>
              <Textarea
                {...fieldProps("content", true)}
                ref={contentInput}
                required
                value={content}
                onChange={(e) => setContent(e.target.value.slice(0, 280))}
                placeholder="Your order is ready to ship."
                maxLength={280}
                className="min-h-28"
              />
              <p id="playground-content-help" className="mt-1.5 text-[0.9375rem] text-soft">{content.length} of 280 characters</p>
              {fieldError("content")}
            </div>
            <div>
              <FieldLabel htmlFor="playground-buttonText" optional>Action label</FieldLabel>
              <Input
                {...fieldProps("buttonText")}
                value={buttonText}
                onChange={(e) => setButtonText(e.target.value)}
                placeholder="Track order"
              />
              {fieldError("buttonText")}
            </div>
            <div>
              <FieldLabel htmlFor="playground-buttonUrl" optional>Action URL</FieldLabel>
              <Input
                {...fieldProps("buttonUrl", true)}
                type="url"
                value={buttonUrl}
                onChange={(e) => setButtonUrl(e.target.value)}
                placeholder="https://example.com/orders"
              />
              <p id="playground-buttonUrl-help" className="mt-1.5 text-[0.9375rem] text-soft">
                If you add an action label, enter a full HTTP or HTTPS link.
              </p>
              {fieldError("buttonUrl")}
            </div>
            {sendError && <p role="alert" className="font-semibold text-danger">{sendError}</p>}
            <Button
              type="submit"
              size="lg"
              disabled={isSending || quotaUnavailable}
              aria-describedby="playground-send-cost playground-quota-balance"
              className="w-full"
            >
              {isSending ? <><LoaderCircle aria-hidden="true" className="animate-spin" />Sending…</> : "Send test notification"}
            </Button>
            <div className="text-[0.9375rem] text-soft">
              <p id="playground-send-cost">If accepted, this test uses one notification from your account quota.</p>
              <p id="playground-quota-balance" role="status">
                {remaining !== undefined ? `Remaining account quota: ${remaining.toLocaleString("en-IN")}.`
                  : owner === undefined ? "Checking account quota…"
                  : "Account quota is unavailable. Reload to try again."}
              </p>
              {remaining === 0 && (
                <Link href="/dashboard/billing" className="inline-block py-1.5 font-semibold text-ink underline underline-offset-4">View billing</Link>
              )}
            </div>
          </form>
        </Card>

        {projectId && recipientId ? (
          <RecipientPreview
            key={JSON.stringify([projectId, recipientId])}
            projectId={projectId as Id<"projects">}
            recipientId={recipientId}
            sent={sent}
            socketUrl={process.env.NEXT_PUBLIC_SOCKET_SERVER_URL}
          />
        ) : (
          <PreviewCard>
            <p className="text-lg font-medium">
              {projectId ? "Enter a recipient to preview notifications." : "Select a project to preview notifications."}
            </p>
          </PreviewCard>
        )}
      </div>
    </PageBody>
  )
}
