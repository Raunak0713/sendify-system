"use client"

import { useId } from "react"
import { Copy } from "lucide-react"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"

/** A public value, such as the project ID, with a copy button joined to it. */
export function CredentialField({ label, value }: { label: string; value: string }) {
  const id = useId()
  const { copy, status } = useCopyToClipboard()

  return (
    <div>
      <p id={id} className="mb-2 font-semibold">{label}</p>
      <div className="flex min-h-12 overflow-hidden rounded-control border-2 bg-cream has-focus-visible:overflow-visible">
        <code aria-labelledby={id} className="flex min-w-0 flex-1 items-center px-4 py-2 font-mono break-all">{value}</code>
        <button
          type="button"
          onClick={() => void copy(value)}
          className="flex w-13 shrink-0 items-center justify-center rounded-r-[6px] border-l-2 hover:bg-peach disabled:opacity-50"
          aria-label={`Copy ${label}`}
          disabled={status === "pending"}
        >
          <Copy className="size-5" aria-hidden="true" />
        </button>
      </div>
      <p role="status" className="not-empty:mt-2 text-soft">
        {status === "pending" && `Copying ${label}…`}
        {status === "copied" && `${label} copied.`}
        {status === "failed" && `Could not copy ${label}. Select and copy it manually.`}
      </p>
    </div>
  )
}
