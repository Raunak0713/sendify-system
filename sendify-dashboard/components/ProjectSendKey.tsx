"use client"

import { useState } from "react"
import { useAction } from "convex/react"
import { Key } from "lucide-react"
import { toast } from "sonner"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"
import { toastStyles } from "../lib/toast"
import { Button } from "./ui/button"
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
    <>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FF4D00]/10">
          <Key className="h-4 w-4 text-[#FFA500]" aria-hidden="true" />
        </div>
        {issuedKey ? (
          <IssuedSendKey value={issuedKey} onDone={() => setIssuedKey(null)} />
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-white/70">Send key</p>
              <p className="mt-1 text-sm text-[#9A9A9A]">
                {configured ? "A server-only send key is configured." : "Create a server-only send key."}
              </p>
            </div>
            <Button type="button" disabled={isIssuing} onClick={() => {
              if (configured) setConfirmReplacement(true)
              else void issue()
            }}>
              {isIssuing ? "Creating key…" : configured ? "Replace send key" : "Create send key"}
            </Button>
          </>
        )}
      </div>

      <Dialog open={confirmReplacement} onOpenChange={setConfirmReplacement}>
        <DialogContent className="border-white/10 bg-[#1A1A1D] text-white">
          <DialogHeader>
            <DialogTitle>Replace the send key?</DialogTitle>
            <DialogDescription className="text-[#9A9A9A]">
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
    </>
  )
}

function IssuedSendKey({ value, onDone }: { value: string; onDone: () => void }) {
  const { copy, status } = useCopyToClipboard()

  return (
    <>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-white/70">Send key</p>
        <p className="mt-1 text-sm text-[#9A9A9A]">Save this key in your server environment. This is the only time it is shown.</p>
        <code className="mt-2 block break-all text-sm text-white">{value}</code>
        <p role="status" className="text-sm text-[#9A9A9A]">
          {status === "pending" && "Copying send key…"}
          {status === "copied" && "Send key copied."}
          {status === "failed" && "Could not copy the send key. Select and copy it manually before closing this view."}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={() => void copy(value)} disabled={status === "pending"}>Copy send key</Button>
        <Button type="button" variant="outline" onClick={onDone}>Done</Button>
      </div>
    </>
  )
}
