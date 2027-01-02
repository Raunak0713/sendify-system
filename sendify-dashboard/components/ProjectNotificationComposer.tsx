"use client"

import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { X } from "lucide-react"
import { toast } from "sonner"
import { toastStyles } from "../lib/toast"
import { MAX_SEND_RECIPIENTS, sendNotificationSchema, type SendNotificationInput } from "../lib/validations"
import { ApiError, notificationApi } from "../services/notification-service"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { Card, CardTitle } from "./ui/card"
import { FieldError, FieldLabel } from "./ui/field"
import { Input } from "./ui/input"
import { Textarea } from "./ui/textarea"

export type ComposerTarget =
  | { kind: "bulk" }
  | { kind: "individual"; memberId: string; userId: string }

type Draft = Required<SendNotificationInput>
const emptyDraft: Draft = { content: "", buttonText: "", buttonUrl: "" }

interface Props {
  projectId: string
  /** The form is closed while there is no target. */
  target: ComposerTarget | null
  memberIds: string[]
  /** Held by the page, which stops the target from changing during a send. */
  isSending: boolean
  onSendingChange: (isSending: boolean) => void
  onClose: () => void
  restoreFocus: () => void
  onBulkAccepted: (recipientCount: number) => void
}

export function ProjectNotificationComposer({
  projectId, target, memberIds, isSending, onSendingChange, onClose, restoreFocus, onBulkAccepted,
}: Props) {
  const id = useId()
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [showValidation, setShowValidation] = useState(false)
  const [sendError, setSendError] = useState("")
  const [review, setReview] = useState<{ userIds: string[]; message: SendNotificationInput } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const messageInput = useRef<HTMLTextAreaElement>(null)
  const pending = useRef(false)
  const intents = useRef(new Map<string, { payload: string; key: string }>())
  const draftId = target?.kind === "individual" ? target.memberId : "__bulk"
  const draft = drafts[draftId] ?? emptyDraft
  const isBulk = target?.kind === "bulk"
  const userIds = target?.kind === "individual" ? [target.userId] : [...new Set(memberIds)].sort()
  const audienceChanged = review && (review.userIds.length !== userIds.length ||
    review.userIds.some((userId, index) => userId !== userIds[index]))
  const audienceError = isBulk ? bulkAudienceError(userIds.length) : ""
  const validation = sendNotificationSchema.safeParse(draft)
  const errors = showValidation && !validation.success ? validation.error.flatten().fieldErrors : {}

  // Errors and the review belong to one target. Drafts stay until they are sent.
  const [shownDraftId, setShownDraftId] = useState(draftId)
  if (shownDraftId !== draftId) {
    setShownDraftId(draftId)
    setShowValidation(false)
    setSendError("")
    setReview(null)
  }

  useEffect(() => {
    if (target) heading.current?.focus()
  }, [target, review])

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
    restoreFocus()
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
    // The form returns first, and the heading takes focus with it.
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
    onSendingChange(true)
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
      restoreFocus()
      toast.success("Notification accepted", toastStyles.success)
    } catch (error) {
      setSendError(sendFailureMessage(error))
    } finally {
      pending.current = false
      onSendingChange(false)
    }
  }

  if (!target) return null

  const recipientCount = review?.userIds.length ?? userIds.length
  const errorText = "font-semibold text-danger"

  return (
    <Card
      as="section"
      tone="sky"
      raised
      aria-labelledby={`${id}-heading`}
      aria-describedby={`${id}-to`}
      className="p-6 max-xl:order-first sm:p-7 xl:sticky xl:top-7"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return
        event.stopPropagation()
        close()
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <CardTitle id={`${id}-heading`} ref={heading} tabIndex={-1} className="pt-1">
          {review ? "Review bulk send" : isBulk ? "Send to all" : "Send"}
        </CardTitle>
        <Button type="button" variant="outline" size="icon" aria-label="Close send form" disabled={isSending} onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>

      <p id={`${id}-to`} className="mt-5">
        <span className="mb-2 block font-semibold">To</span>{" "}
        <Badge outlined className="break-all">
          {target.kind === "bulk" ? `${recipientCount} ${recipientCount === 1 ? "recipient" : "recipients"}` : target.userId}
        </Badge>
      </p>

      {review ? (
        <div className="mt-6 space-y-5">
          <dl className="space-y-4 rounded-box border-2 bg-cream p-5 text-lg [&_dd]:font-semibold [&_dt]:text-base [&_dt]:text-soft">
            <div>
              <dt>Uses from your allocation</dt>
              <dd>{review.userIds.length} {review.userIds.length === 1 ? "notification" : "notifications"}</dd>
            </div>
            <div>
              <dt>Message</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere">{review.message.content}</dd>
            </div>
            {review.message.buttonText && (
              <div>
                <dt>Button text</dt>
                <dd className="wrap-anywhere">{review.message.buttonText}</dd>
              </div>
            )}
            {review.message.buttonUrl && (
              <div>
                <dt>Button URL</dt>
                <dd className="break-all">{review.message.buttonUrl}</dd>
              </div>
            )}
          </dl>
          {audienceChanged && (
            <p role="alert" className={errorText}>The recipients changed. Return to the draft to review the current list.</p>
          )}
          {sendError && <p role="alert" className={errorText}>{sendError}</p>}
          <Button
            type="button"
            size="lg"
            className="w-full"
            disabled={isSending || !!audienceChanged}
            onClick={() => void send(review.userIds, review.message)}
          >
            {isSending ? "Sending…" : `Send to ${review.userIds.length}`}
          </Button>
          <Button type="button" variant="outline" className="h-12 w-full" disabled={isSending} onClick={editDraft}>Back to draft</Button>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <FieldLabel htmlFor={`${id}-content`}>Message</FieldLabel>
              <span id={`${id}-counter`} className="text-[0.9375rem]">{draft.content.length}/280<span className="sr-only"> characters</span></span>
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
              placeholder="Your order is ready to ship."
            />
            {errors.content && <FieldError id={`${id}-content-error`} role="alert">{errors.content[0]}</FieldError>}
          </div>
          <div>
            <FieldLabel htmlFor={`${id}-button-text`} optional>Button text</FieldLabel>
            <Input
              id={`${id}-button-text`}
              name="buttonText"
              value={draft.buttonText}
              maxLength={64}
              disabled={isSending}
              onChange={(event) => updateDraft("buttonText", event.target.value)}
              aria-invalid={errors.buttonText ? true : undefined}
              aria-describedby={errors.buttonText ? `${id}-button-text-error` : undefined}
              placeholder="Track order"
            />
            {errors.buttonText && <FieldError id={`${id}-button-text-error`} role="alert">{errors.buttonText[0]}</FieldError>}
          </div>
          <div>
            <FieldLabel htmlFor={`${id}-button-url`} optional>Button URL</FieldLabel>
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
              placeholder="https://example.com/orders"
            />
            {errors.buttonUrl && <FieldError id={`${id}-button-url-error`} role="alert">{errors.buttonUrl[0]}</FieldError>}
          </div>
          {audienceError && <p role="alert" className={errorText}>{audienceError}</p>}
          {sendError && <p role="alert" className={errorText}>{sendError}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={isSending || !!audienceError}>
            {isSending ? "Sending…" : isBulk ? "Review send" : "Send notification"}
          </Button>
          <p className="text-[0.9375rem]">Closing keeps this draft while you stay on this page.</p>
        </form>
      )}
    </Card>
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
  if (count === 0) return "No recipients are available to receive this send."
  if (count > MAX_SEND_RECIPIENTS) {
    return `Bulk sends support up to ${MAX_SEND_RECIPIENTS} recipients. Use individual sends or send to a smaller audience through your server integration.`
  }
  return ""
}
