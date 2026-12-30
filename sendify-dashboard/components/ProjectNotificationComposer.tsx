"use client"

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react"
import { toast } from "sonner"
import { toastStyles } from "../lib/toast"
import { MAX_SEND_RECIPIENTS, sendNotificationSchema, type SendNotificationInput } from "../lib/validations"
import { ApiError, notificationApi } from "../services/notification-service"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog"
import { Input } from "./ui/input"
import { Textarea } from "./ui/textarea"

export type ComposerTarget =
  | { kind: "bulk" }
  | { kind: "individual"; memberId: string; userId: string }

type Draft = Required<SendNotificationInput>
const emptyDraft: Draft = { content: "", buttonText: "", buttonUrl: "" }
const fieldClassName = "bg-[#0F0F11] border-white/10 text-white rounded-xl min-h-11 text-base"

interface Props {
  projectId: string
  projectName: string
  target: ComposerTarget | null
  memberIds: string[]
  onClose: () => void
  restoreFocus: () => void
  onBulkAccepted: (recipientCount: number) => void
}

export function ProjectNotificationComposer({
  projectId, projectName, target, memberIds, onClose, restoreFocus, onBulkAccepted,
}: Props) {
  const id = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [showValidation, setShowValidation] = useState(false)
  const [sendError, setSendError] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [review, setReview] = useState<{ userIds: string[]; message: SendNotificationInput } | null>(null)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const messageInput = useRef<HTMLTextAreaElement>(null)
  const [dialogPosition, setDialogPosition] = useState<CSSProperties>()
  const pending = useRef(false)
  const intents = useRef(new Map<string, { payload: string; key: string }>())
  const draftId = target?.kind === "individual" ? target.memberId : "__bulk"
  const draft = drafts[draftId] ?? emptyDraft
  const isBulk = target?.kind === "bulk"
  const userIds = target?.kind === "individual" ? [target.userId] : [...new Set(memberIds)].sort()
  const audienceChanged = review && (review.userIds.length !== userIds.length ||
    review.userIds.some((userId, index) => userId !== userIds[index]))
  const audienceError = isBulk ? bulkAudienceError(userIds.length) : ""
  const open = target !== null
  const validation = sendNotificationSchema.safeParse(draft)
  const errors = showValidation && !validation.success ? validation.error.flatten().fieldErrors : {}

  useEffect(() => {
    const viewport = window.visualViewport
    if (!open || !viewport) return

    const fitDialog = () => setDialogPosition({
      top: viewport.offsetTop + viewport.height / 2,
      maxHeight: Math.max(0, viewport.height - 16),
    })
    fitDialog()
    viewport.addEventListener("resize", fitDialog)
    viewport.addEventListener("scroll", fitDialog)
    return () => {
      viewport.removeEventListener("resize", fitDialog)
      viewport.removeEventListener("scroll", fitDialog)
    }
  }, [open])

  useEffect(() => {
    if (review) reviewHeading.current?.focus()
  }, [review])

  const updateDraft = (field: keyof Draft, value: string) => {
    setDrafts((current) => ({
      ...current,
      [draftId]: { ...(current[draftId] ?? emptyDraft), [field]: value },
    }))
    setSendError("")
  }

  const close = () => {
    if (pending.current) return

    setShowValidation(false)
    setSendError("")
    setReview(null)
    onClose()
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!target || pending.current || audienceError) return

    if (!validation.success) {
      setShowValidation(true)
      const invalidField = event.currentTarget.elements.namedItem(String(validation.error.issues[0]?.path[0]))
      if (invalidField instanceof HTMLElement) {
        requestAnimationFrame(() => invalidField.focus())
      }
      return
    }

    if (isBulk) {
      setReview({ userIds, message: validation.data })
      return
    }
    void send(userIds, validation.data)
  }

  const editDraft = () => {
    setSendError("")
    setReview(null)
    requestAnimationFrame(() => messageInput.current?.focus())
  }

  const send = async (recipients: string[], { content, buttonText, buttonUrl }: SendNotificationInput) => {
    if (pending.current) return

    const payload = {
      userIds: recipients,
      projectId,
      content,
      buttonText: buttonText || undefined,
      buttonUrl: buttonUrl || undefined,
    }
    const payloadKey = JSON.stringify(payload)
    let intent = intents.current.get(draftId)
    if (intent?.payload !== payloadKey) {
      intent = { payload: payloadKey, key: crypto.randomUUID() }
      intents.current.set(draftId, intent)
    }

    pending.current = true
    setIsSending(true)
    setSendError("")
    try {
      await notificationApi.send(payload, intent.key)
      intents.current.delete(draftId)
      setDrafts((current) => {
        const next = { ...current }
        delete next[draftId]
        return next
      })
      setShowValidation(false)
      setReview(null)
      if (isBulk) onBulkAccepted(recipients.length)
      onClose()
      toast.success("Notification queued for delivery", toastStyles.success)
    } catch (error) {
      setSendError(sendFailureMessage(error))
    } finally {
      pending.current = false
      setIsSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && close()}>
      <DialogContent
        ref={dialogRef}
        className="max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain bg-[#1A1A1D] border-white/10 text-white sm:max-w-md"
        style={dialogPosition}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          dialogRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle ref={reviewHeading} tabIndex={-1} className="focus:outline-none">
            {review ? "Review bulk send" : isBulk ? "Send to All" : "Send Notification"}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere] text-[#B2B2B2]">
            {isBulk
              ? `Project: ${projectName}. Recipients: ${review?.userIds.length ?? userIds.length}.`
              : `Recipient: ${target?.userId ?? ""}`}
          </DialogDescription>
        </DialogHeader>
        {review ? (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 rounded-xl bg-black/20 p-3 text-sm">
              <div>
                <dt className="text-[#B2B2B2]">Audience</dt>
                <dd>{review.userIds.length} project {review.userIds.length === 1 ? "member" : "members"}</dd>
              </div>
              <div>
                <dt className="text-[#B2B2B2]">Estimated quota debit</dt>
                <dd>{review.userIds.length} {review.userIds.length === 1 ? "notification" : "notifications"}</dd>
              </div>
              <div className="col-span-2 min-w-0">
                <dt className="text-[#B2B2B2]">Message</dt>
                <dd className="whitespace-pre-wrap break-words">{review.message.content}</dd>
              </div>
              {review.message.buttonText && (
                <div className="col-span-2 min-w-0">
                  <dt className="text-[#B2B2B2]">Button text</dt>
                  <dd className="break-words">{review.message.buttonText}</dd>
                </div>
              )}
              {review.message.buttonUrl && (
                <div className="col-span-2 min-w-0">
                  <dt className="text-[#B2B2B2]">Button URL</dt>
                  <dd className="break-all">{review.message.buttonUrl}</dd>
                </div>
              )}
            </dl>
            {audienceChanged && (
              <p role="alert" className="text-sm text-red-400">Membership changed. Return to the draft to review the current audience.</p>
            )}
            {sendError && <p role="alert" className="text-sm text-red-400">{sendError}</p>}
            <p className="text-sm text-[#B2B2B2]">Cancel keeps this draft while you stay on this project page.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" className="min-h-11" disabled={isSending} onClick={close}>Cancel</Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={isSending} onClick={editDraft}>Back to draft</Button>
              <Button
                type="button"
                className="min-h-11"
                disabled={isSending || !!audienceChanged}
                onClick={() => void send(review.userIds, review.message)}
              >
                {isSending ? "Sending…" : `Send to ${review.userIds.length}`}
              </Button>
            </div>
          </div>
        ) : (
          <form noValidate onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${id}-content`} className="text-sm">Message</label>
                <span id={`${id}-counter`} className="text-sm text-[#B2B2B2]">{draft.content.length}/280 characters</span>
              </div>
              <Textarea
                ref={messageInput}
                id={`${id}-content`}
                name="content"
                required
                disabled={isSending}
                aria-invalid={errors.content ? true : undefined}
                aria-describedby={errors.content ? `${id}-content-error ${id}-counter` : `${id}-counter`}
                maxLength={280}
                value={draft.content}
                onChange={(event) => updateDraft("content", event.target.value)}
                placeholder="Type your message..."
                className={fieldClassName}
              />
              {errors.content && <p id={`${id}-content-error`} role="alert" className="text-sm text-red-400">{errors.content[0]}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${id}-button-text`} className="text-sm">Button text (optional)</label>
              <Input
                id={`${id}-button-text`}
                name="buttonText"
                value={draft.buttonText}
                maxLength={64}
                disabled={isSending}
                onChange={(event) => updateDraft("buttonText", event.target.value)}
                aria-invalid={errors.buttonText ? true : undefined}
                aria-describedby={errors.buttonText ? `${id}-button-text-error` : undefined}
                placeholder="View details"
                className={fieldClassName}
              />
              {errors.buttonText && <p id={`${id}-button-text-error`} role="alert" className="text-sm text-red-400">{errors.buttonText[0]}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${id}-button-url`} className="text-sm">Button URL (optional)</label>
              <Input
                id={`${id}-button-url`}
                type="url"
                name="buttonUrl"
                value={draft.buttonUrl}
                maxLength={512}
                disabled={isSending}
                onChange={(event) => updateDraft("buttonUrl", event.target.value)}
                aria-invalid={errors.buttonUrl ? true : undefined}
                aria-describedby={errors.buttonUrl ? `${id}-button-url-error` : undefined}
                placeholder="https://example.com"
                className={fieldClassName}
              />
              {errors.buttonUrl && <p id={`${id}-button-url-error`} role="alert" className="text-sm text-red-400">{errors.buttonUrl[0]}</p>}
            </div>
            {audienceError && <p role="alert" className="text-sm text-red-400">{audienceError}</p>}
            {sendError && <p role="alert" className="text-sm text-red-400">{sendError}</p>}
            <p className="text-sm text-[#B2B2B2]">Closing keeps this draft while you stay on this project page.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" className="min-h-11" disabled={isSending} onClick={close}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={isSending || !!audienceError}>
                {isSending ? "Sending…" : isBulk ? "Review send" : "Send Notification"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function sendFailureMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Your draft is saved. Sign in to this project before retrying."
    if (error.status === 429) return "Your draft is saved. Wait a moment before retrying."
    if (error.message === "Insufficient notification quota") {
      return "Insufficient notification quota. Your draft is saved. Check your remaining quota in Billing before retrying."
    }
    if (error.status === 400) return "The request was rejected. Your draft is saved. Review the message and recipients before retrying."
  }
  return "We could not confirm acceptance. Your draft is saved. Retry the same send to check its status."
}

function bulkAudienceError(count: number) {
  if (count === 0) return "No members are available to receive this send."
  if (count > MAX_SEND_RECIPIENTS) {
    return `Bulk sends support up to ${MAX_SEND_RECIPIENTS} recipients. Use individual sends or send to a smaller audience through your server integration.`
  }
  return ""
}
