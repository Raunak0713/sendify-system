"use client"

import { useState } from "react"
import { useAction } from "convex/react"
import { KeyRound } from "lucide-react"
import { toast } from "sonner"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"
import { toastStyles } from "../lib/toast"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { Card, CardTitle } from "./ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog"

type Props = {
  projectId: Id<"projects">
  configured: boolean
  version: number
}

export function ProjectSendKey({ projectId, configured, version }: Props) {
  const issueSendKey = useAction(api.project.issueSendKey)
  const [issuedKey, setIssuedKey] = useState<string | null>(null)
  const [isIssuing, setIsIssuing] = useState(false)
  const [confirmReplacement, setConfirmReplacement] = useState(false)

  async function issue() {
    if (isIssuing) return
    setIsIssuing(true)
    try {
      const { apiKey } = await issueSendKey({ projectId, expectedVersion: version })
      setIssuedKey(apiKey)
      setConfirmReplacement(false)
    } catch {
      toast.error("Could not issue a send key. Reload the project and try again.", toastStyles.error)
    } finally {
      setIsIssuing(false)
    }
  }

  return (
    <Card as="section" aria-labelledby="send-key-heading" tone="lavender" raised className="flex flex-col gap-5 p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle id="send-key-heading">Send key</CardTitle>
        {configured || issuedKey
          ? <Badge outlined dot="success">Configured</Badge>
          : <Badge outlined tone="peach" dot="danger">Not created</Badge>}
      </div>

      {issuedKey ? (
        <IssuedSendKey value={issuedKey} onDone={() => setIssuedKey(null)} />
      ) : (
        <>
          <div className="flex items-center gap-4 rounded-box border-2 bg-cream px-5 py-4">
            <KeyRound className="size-7 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-lg font-semibold">Server only</p>
              <p className="text-soft">Shown once, when you create it</p>
            </div>
          </div>
          <p className="text-lg font-medium">
            {configured
              ? "Replacing the key stops the current one immediately. Update your server with the new key."
              : "Your server uses this key to send notifications for this project."}
          </p>
          <Button
            type="button"
            variant={configured ? "outline" : "default"}
            className="h-12 self-start text-lg"
            disabled={isIssuing}
            onClick={() => {
              if (configured) setConfirmReplacement(true)
              else void issue()
            }}
          >
            {isIssuing ? "Creating key…" : configured ? "Replace send key" : "Create send key"}
          </Button>
        </>
      )}

      <Dialog open={confirmReplacement} onOpenChange={setConfirmReplacement}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace the send key?</DialogTitle>
            <DialogDescription>
              The current key will stop working immediately. Update your server integration with the new key.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmReplacement(false)} disabled={isIssuing}>
              Cancel
            </Button>
            <Button type="button" onClick={issue} disabled={isIssuing}>
              {isIssuing ? "Creating key…" : "Replace key"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function IssuedSendKey({ value, onDone }: { value: string; onDone: () => void }) {
  const { copy, status } = useCopyToClipboard()

  return (
    <>
      <p className="text-lg font-medium">Save this key in your server environment. This is the only time it is shown.</p>
      <code className="block rounded-box border-2 bg-cream px-5 py-4 font-mono break-all">{value}</code>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={() => void copy(value)} disabled={status === "pending"}>Copy send key</Button>
        <Button type="button" variant="outline" onClick={onDone}>Done</Button>
      </div>
      <p role="status" className="empty:hidden">
        {status === "pending" && "Copying send key…"}
        {status === "copied" && "Send key copied."}
        {status === "failed" && "Could not copy the send key. Select and copy it manually before closing this view."}
      </p>
    </>
  )
}
