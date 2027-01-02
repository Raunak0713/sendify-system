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
        className="bg-peach sm:max-w-lg [&>button]:hidden"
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
        <div className="flex items-start gap-4">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-7 shrink-0" />
          <div className="min-w-0 space-y-3">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="text-ink wrap-anywhere">{description}</DialogDescription>
          </div>
        </div>
        <span role="status" className="sr-only">{pending ? pendingLabel : ""}</span>
        {failed && <p role="alert" className="font-semibold text-danger">{failureMessage}</p>}
        <DialogFooter>
          <Button
            ref={cancelButton}
            variant="outline"
            aria-disabled={pending}
            onClick={cancel}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            aria-disabled={pending}
            className="bg-danger text-white hover:bg-danger hover:underline hover:underline-offset-4"
            onClick={confirm}
          >
            {pending ? pendingLabel : actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
