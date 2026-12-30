"use client"

import { useRef, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./ui/dialog"

type DestructiveActionDialogProps = {
  open: boolean
  title: string
  description: string
  actionLabel: string
  pendingLabel: string
  failureMessage: string
  onConfirm: () => Promise<unknown>
  onClose: () => void
  onSuccess: () => void
  restoreFocus: (confirmed: boolean) => void
}

export function DestructiveActionDialog({
  open,
  title,
  description,
  actionLabel,
  pendingLabel,
  failureMessage,
  onConfirm,
  onClose,
  onSuccess,
  restoreFocus,
}: DestructiveActionDialogProps) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const inProgress = useRef(false)
  const confirmed = useRef(false)
  const cancelButton = useRef<HTMLButtonElement>(null)

  function cancel() {
    if (inProgress.current) return
    setFailed(false)
    onClose()
  }

  async function confirm() {
    if (inProgress.current) return
    inProgress.current = true
    setPending(true)
    setFailed(false)
    try {
      await onConfirm()
    } catch {
      setFailed(true)
      return
    } finally {
      inProgress.current = false
      setPending(false)
    }
    confirmed.current = true
    onClose()
    onSuccess()
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && cancel()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto rounded-2xl border-white/10 bg-[#1A1A1D] [&>button]:hidden"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          confirmed.current = false
          cancelButton.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus(confirmed.current)
        }}
      >
        <div className="flex items-start gap-3">
          <AlertTriangle aria-hidden="true" className="size-5 shrink-0 text-red-400" />
          <div className="min-w-0 space-y-2">
            <DialogTitle className="break-words text-xl text-white">{title}</DialogTitle>
            <DialogDescription className="break-words text-[#AAA]">{description}</DialogDescription>
          </div>
        </div>
        <span role="status" className="sr-only">{pending ? pendingLabel : ""}</span>
        {failed && <p role="alert" className="text-sm text-red-300">{failureMessage}</p>}
        <DialogFooter>
          <Button
            ref={cancelButton}
            variant="ghost"
            aria-disabled={pending}
            onClick={cancel}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            aria-disabled={pending}
            className="aria-disabled:opacity-60"
            onClick={confirm}
          >
            {pending ? pendingLabel : actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
