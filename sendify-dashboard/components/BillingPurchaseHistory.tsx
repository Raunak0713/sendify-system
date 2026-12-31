"use client"

import { useId, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import { api } from "../convex/_generated/api"

const pageSize = 15
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", currencyDisplay: "code", minimumFractionDigits: 0,
})
const dateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" })
const statusLabels = {
  started: "Checkout started",
  pending: "Awaiting capture",
  credited: "Credited",
  failed: "Payment failed",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
}
const smallButton = "rounded-lg bg-white/[0.08] px-3 py-2 text-sm font-medium text-white hover:bg-white/[0.14] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 disabled:opacity-50"

function SupportReference({ reference }: { reference: string }) {
  const [feedback, setFeedback] = useState("")

  async function copyReference() {
    setFeedback("")
    try {
      await navigator.clipboard.writeText(reference)
      setFeedback("Support reference copied.")
    } catch {
      setFeedback("Could not copy the support reference. Select and copy it manually.")
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <p className="min-w-0 break-all text-sm text-[#C1C1C1]">Support reference <code>{reference}</code></p>
      <button
        type="button"
        aria-label={`Copy support reference ${reference}`}
        onClick={copyReference}
        className={smallButton}
      >
        Copy support reference
      </button>
      <span aria-live="polite" className="text-sm text-[#C1C1C1]">{feedback}</span>
    </div>
  )
}

export default function BillingPurchaseHistory() {
  const titleId = useId()
  const { results, status, loadMore } = usePaginatedQuery(api.billing.getPurchaseHistory, {}, { initialNumItems: pageSize })

  return (
    <section aria-labelledby={titleId} aria-busy={status === "LoadingFirstPage"} className="space-y-3">
      <h2 id={titleId} className="text-lg font-semibold text-white">Purchase history</h2>
      {status === "LoadingFirstPage" && <p className="text-sm text-[#9A9A9A]">Loading purchases…</p>}
      {status === "Exhausted" && results.length === 0 && <p className="text-sm text-[#9A9A9A]">No purchases yet.</p>}
      {results.length > 0 && (
        <ul className="space-y-3">
          {results.map((purchase) => (
            <li key={purchase.reference} className="rounded-2xl border border-white/[0.06] bg-[#1A1A1D]/60 p-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <p className="font-semibold text-white">{currencyFormatter.format(purchase.amountPaise / 100)}</p>
                <p className="text-sm text-[#C1C1C1]">{purchase.notifications.toLocaleString("en-IN")} notifications in order</p>
                <p aria-live="polite" className="text-sm font-medium text-white">{statusLabels[purchase.status]}</p>
              </div>
              {purchase.status === "partially_refunded" && (
                <p className="text-sm text-[#C1C1C1]">{purchase.creditedNotifications.toLocaleString("en-IN")} notifications credited after refund</p>
              )}
              <p className="mt-2 text-sm text-[#C1C1C1]">
                Started <time dateTime={new Date(purchase.createdAt).toISOString()}>{dateFormatter.format(purchase.createdAt)}</time>
              </p>
              <SupportReference reference={purchase.reference} />
            </li>
          ))}
        </ul>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <button type="button" disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)} className={smallButton}>
          {status === "LoadingMore" ? "Loading purchases…" : "Load more purchases"}
        </button>
      )}
    </section>
  )
}
