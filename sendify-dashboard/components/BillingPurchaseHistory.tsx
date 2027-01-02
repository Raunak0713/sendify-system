"use client"

import { useId, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import { Copy } from "lucide-react"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { Card, CardTitle, type Tone } from "./ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table"
import { api } from "../convex/_generated/api"

const pageSize = 15
const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0,
})
const dateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" })
const dayFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })
const statusLabels = {
  started: "Checkout started",
  pending: "Awaiting capture",
  credited: "Credited",
  failed: "Payment failed",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
}
const statusTones: Record<keyof typeof statusLabels, Tone> = {
  started: "sky",
  pending: "sky",
  credited: "mint",
  failed: "peach",
  partially_refunded: "lavender",
  refunded: "lavender",
}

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
    <div className="text-[0.9375rem] text-soft">
      <div className="flex items-center gap-2">
        <p className="min-w-0 break-all">Support reference <code className="font-mono">{reference}</code></p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Copy support reference ${reference}`}
          title="Copy support reference"
          onClick={copyReference}
        >
          <Copy aria-hidden="true" />
        </Button>
      </div>
      <p aria-live="polite">{feedback}</p>
    </div>
  )
}

export default function BillingPurchaseHistory() {
  const titleId = useId()
  const { results, status, loadMore } = usePaginatedQuery(api.billing.getPurchaseHistory, {}, { initialNumItems: pageSize })

  return (
    <Card as="section" aria-labelledby={titleId} aria-busy={status === "LoadingFirstPage"} className="overflow-hidden">
      <CardTitle id={titleId} className="px-5 pt-6 pb-5 sm:px-6">Purchase history</CardTitle>
      {status === "LoadingFirstPage" && <p className="border-t-[1.5px] px-6 py-8 text-lg">Loading purchases…</p>}
      {status === "Exhausted" && results.length === 0 && <p className="border-t-[1.5px] px-6 py-8 text-lg">No purchases yet.</p>}
      {results.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow><TableHead>Amount</TableHead><TableHead>Started</TableHead><TableHead>Status</TableHead></TableRow>
          </TableHeader>
          {results.map((purchase) => (
            <TableBody key={purchase.reference}>
              <TableRow>
                <TableCell className="pb-1 align-top">
                  <p className="text-lg font-bold">{currencyFormatter.format(purchase.amountPaise / 100)}</p>
                  <p className="text-[0.9375rem] sm:whitespace-nowrap">{purchase.notifications.toLocaleString("en-IN")} notifications</p>
                </TableCell>
                <TableCell className="pb-1 align-top">
                  <time
                    dateTime={new Date(purchase.createdAt).toISOString()}
                    title={dateFormatter.format(purchase.createdAt)}
                    className="font-medium sm:text-lg sm:whitespace-nowrap"
                  >
                    {dayFormatter.format(purchase.createdAt)}
                  </time>
                </TableCell>
                <TableCell className="pb-1 align-top">
                  <Badge aria-live="polite" tone={statusTones[purchase.status]}>{statusLabels[purchase.status]}</Badge>
                  {purchase.status === "partially_refunded" && (
                    <p className="mt-1 text-[0.9375rem]">{purchase.creditedNotifications.toLocaleString("en-IN")} notifications credited after refund</p>
                  )}
                </TableCell>
              </TableRow>
              <TableRow className="[tbody_&]:border-t-0">
                <TableCell colSpan={3} className="pt-0"><SupportReference reference={purchase.reference} /></TableCell>
              </TableRow>
            </TableBody>
          ))}
        </Table>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div className="border-t-[1.5px] px-6 py-4">
          <Button type="button" variant="outline" disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>
            {status === "LoadingMore" ? "Loading purchases…" : "Load more purchases"}
          </Button>
        </div>
      )}
    </Card>
  )
}
