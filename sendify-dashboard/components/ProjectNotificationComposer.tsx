"use client"

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react"
import { toast } from "sonner"
import { toastStyles } from "../lib/toast"
import { sendNotificationSchema, type SendNotificationInput } from "../lib/validations"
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
  target: ComposerTarget | null
  memberIds: string[]
  onClose: () => void
  restoreFocus: () => void
}

export function ProjectNotificationComposer({ projectId, target, memberIds, onClose, restoreFocus }: Props) {
  const id = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [showValidation, setShowValidation] = useState(false)
  const [sendError, setSendError] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [dialogPosition, setDialogPosition] = useState<CSSProperties>()
  const pending = useRef(false)
  const intents = useRef(new Map<string, { payload: string; key: string }>())
  const draftId = target?.kind === "individual" ? target.memberId : "__bulk"
  const draft = drafts[draftId] ?? emptyDraft
  const userIds = target?.kind === "individual" ? [target.userId] : memberIds
  const isBulk = target?.kind === "bulk"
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
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!target || pending.current) return

    if (!validation.success) {
      setShowValidation(true)
      const invalidField = event.currentTarget.elements.namedItem(String(validation.error.issues[0]?.path[0]))
      if (invalidField instanceof HTMLElement) {
        requestAnimationFrame(() => invalidField.focus())
      }
      return
    }

    const { content, buttonText, buttonUrl } = validation.data
    const payload = {
      userIds: [...new Set(userIds)].sort(),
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
          <DialogTitle>{isBulk ? "Send to All" : "Send Notification"}</DialogTitle>
          <DialogDescription className="break-all text-[#B2B2B2]">
            {isBulk ? `Recipients: ${userIds.length} project members` : `Recipient: ${target?.userId ?? ""}`}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${id}-content`} className="text-sm">Message</label>
              <span id={`${id}-counter`} className="text-sm text-[#B2B2B2]">{draft.content.length}/280 characters</span>
            </div>
            <Textarea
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
          {sendError && <p role="alert" className="text-sm text-red-400">{sendError}</p>}
          <p className="text-sm text-[#B2B2B2]">Closing keeps this draft while you stay on this project page.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" className="min-h-11" disabled={isSending} onClick={close}>Cancel</Button>
            <Button type="submit" className="min-h-11" disabled={isSending || userIds.length === 0}>
              {isSending ? "Sending…" : isBulk ? "Send to All" : "Send Notification"}
            </Button>
          </div>
        </form>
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
