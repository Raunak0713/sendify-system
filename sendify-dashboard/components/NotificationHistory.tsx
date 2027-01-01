"use client"

import { relayRecoveryMessage } from "@/lib/relay-publication"
import { useRef, useState, type FormEvent } from "react"
import { usePaginatedQuery, useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { Skeleton } from "./ui/skeleton"
import { Bell, Calendar } from "lucide-react"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { HISTORY_PAGE_SIZE } from "../lib/history-pagination"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"
import { ErrorBoundary } from "./ErrorBoundary"

type HistoryFilter = { from?: number; before?: number; reference?: string }
type HistoryRow = (typeof api.notification.getNotificationPageByProject)["_returnType"]["page"][number]
const emptyDraft = { from: "", through: "", reference: "" }

function localDate(value: string, days = 0) {
  if (!value) return undefined
  const date = new Date(`${value}T00:00:00`)
  date.setDate(date.getDate() + days)
  return date.getTime()
}

export function NotificationHistory({ projectId, onSendTest }: {
  projectId: Id<"projects">;
  onSendTest: () => void;
}) {
  const [draft, setDraft] = useState(emptyDraft)
  const [filter, setFilter] = useState<HistoryFilter>({})
  const [retry, setRetry] = useState(0)
  const resultsRegion = useRef<HTMLDivElement>(null)
  const invalidRange = !!(draft.from && draft.through && draft.from > draft.through)

  function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (invalidRange) return
    setFilter({
      from: localDate(draft.from),
      before: localDate(draft.through, 1),
      reference: draft.reference.trim() || undefined,
    })
  }

  return (
    <section aria-label="Notification history" className="space-y-4">
      <form
        aria-label="Filter notification history"
        onSubmit={applyFilter}
        className="grid gap-3 rounded-2xl border border-white/5 bg-[#1A1A1D]/80 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4"
      >
        <label className="min-w-0 space-y-1">
          <span>From date</span>
          <Input type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </label>
        <label className="min-w-0 space-y-1">
          <span>Through date</span>
          <Input
            type="date"
            value={draft.through}
            aria-invalid={invalidRange}
            aria-describedby={invalidRange ? "history-date-error" : undefined}
            onChange={(event) => setDraft({ ...draft, through: event.target.value })}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span>Notification reference</span>
          <Input
            type="search"
            value={draft.reference}
            maxLength={128}
            onChange={(event) => setDraft({ ...draft, reference: event.target.value })}
          />
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <Button type="submit" variant="outline">Apply filters</Button>
          <Button type="button" variant="ghost" onClick={() => { setDraft(emptyDraft); setFilter({}) }}>
            Clear filters
          </Button>
        </div>
        {invalidRange && (
          <p role="alert" id="history-date-error" className="text-red-400 sm:col-span-full">
            Through date must be on or after From date.
          </p>
        )}
      </form>
      <div ref={resultsRegion} role="region" aria-label="History results" tabIndex={-1}>
        <ErrorBoundary
          key={JSON.stringify([filter, retry])}
          fallback={(
            <div className="space-y-3 rounded-2xl border border-white/5 bg-[#1A1A1D]/80 p-6">
              <p role="alert" className="text-sm text-red-300">
                Could not load notification history for this project. Try again.
              </p>
              <Button variant="outline" onClick={() => {
                resultsRegion.current?.focus()
                setRetry((attempt) => attempt + 1)
              }}>
                Retry history
              </Button>
            </div>
          )}
        >
          <HistoryResults projectId={projectId} filter={filter} onSendTest={onSendTest} />
        </ErrorBoundary>
      </div>
    </section>
  )
}

function HistoryResults({ projectId, filter, onSendTest }: {
  projectId: Id<"projects">;
  filter: HistoryFilter;
  onSendTest: () => void;
}) {
  const { from, before, reference } = filter
  const args = { projectId, from, before }
  const { results, status, loadMore } = usePaginatedQuery(
    api.notification.getNotificationPageByProject, reference ? "skip" : args, { initialNumItems: HISTORY_PAGE_SIZE },
  )
  const match = useQuery(
    api.notification.getNotificationByProjectReference, reference ? { ...args, reference } : "skip",
  )
  const [requestedMore, setRequestedMore] = useState(false)
  const loading = reference ? match === undefined : status === "LoadingFirstPage"
  const notifications = reference ? match ? [match] : [] : results
  const filtered = !!(from !== undefined || before !== undefined || reference)

  if (loading) {
    return (
      <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 p-6 space-y-4">
        <p role="status" aria-label="Loading notification history" className="text-sm text-[#9A9A9A]">
          Loading notification history…
        </p>
        {[...Array(3)].map((_, i) => (
          <Skeleton key={i} aria-hidden="true" className="h-16 rounded-xl bg-white/5" />
        ))}
      </div>
    )
  }

  if (notifications.length === 0 && (reference || status === "Exhausted")) {
    return (
      <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 p-12 flex flex-col items-center text-center">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-4">
          <Bell className="w-6 h-6 text-[#FFA500]" />
        </div>
        <p className="text-white font-medium mb-1">{filtered ? "No matching notifications" : "No notifications yet"}</p>
        <p className="text-sm text-[#9A9A9A] max-w-sm">
          {filtered ? "Change the dates or notification reference and try again." : "Notifications accepted for this project will appear here."}
        </p>
        {!filtered && <Button className="mt-4" variant="outline" onClick={onSendTest}>Go to test send</Button>}
      </div>
    )
  }

  return (
    <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 overflow-hidden">
      <ul className="divide-y divide-white/5">
        {notifications.map((notification) => <HistoryItem key={notification._id} notification={notification} />)}
      </ul>
      {!reference && (status !== "Exhausted" || requestedMore) && (
        <div className="border-t border-white/5 p-4">
          <Button
            variant="outline"
            aria-disabled={status !== "CanLoadMore"}
            onClick={() => {
              if (status !== "CanLoadMore") return
              setRequestedMore(true)
              loadMore(HISTORY_PAGE_SIZE)
            }}
          >
            {status === "Exhausted" ? "All matching notifications loaded" :
              status === "LoadingMore" ? "Loading older notifications…" : "Load older notifications"}
          </Button>
        </div>
      )}
    </div>
  )
}

function HistoryItem({ notification: n }: { notification: HistoryRow }) {
  const { copy, status } = useCopyToClipboard()
  const created = new Date(n._creationTime)
  const copyReference = n.supportReference ?? n._id

  return (
    <li className="p-5 hover:bg-white/[0.02] transition-colors">
      <p className="break-words text-sm text-white">{n.content}</p>
      <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-[#9A9A9A]">
        <time className="flex items-center gap-1" dateTime={created.toISOString()}>
          <Calendar size={11} aria-hidden="true" />
          {created.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
        </time>
        {n.acceptedRecipientCount !== undefined ? (
          <span>{n.acceptedRecipientCount} accepted recipient{n.acceptedRecipientCount !== 1 ? "s" : ""}</span>
        ) : (
          <span>Accepted recipient count unavailable</span>
        )}
        {n.buttonText && <span>Has button</span>}
      </div>
      <details className="mt-3 text-sm text-[#9A9A9A]">
        <summary className="w-fit cursor-pointer text-white">Details</summary>
        <dl className="mt-2 space-y-2">
          <div>
            <dt>Status</dt>
            <dd className="text-white">{n.acceptedRecipientCount === undefined ? "Recorded" : "Accepted"}</dd>
          </div>
          <div>
            <dt>Live update</dt>
            <dd className="text-white"><LiveDispatch dispatch={n.liveDispatch} /></dd>
          </div>
          <div>
            <dt>Notification reference</dt>
            <dd className="break-all font-mono text-white">{n._id}</dd>
          </div>
          {n.supportReference && (
            <div>
              <dt>Support reference</dt>
              <dd className="break-all font-mono text-white">{n.supportReference}</dd>
            </div>
          )}
        </dl>
        <Button variant="outline" size="sm" className="mt-2" aria-disabled={status === "pending"} onClick={() => void copy(copyReference)}>
          {n.supportReference ? "Copy support reference" : "Copy reference"}
        </Button>
        <p role="status" className="mt-1">
          {status === "copied" ? "Reference copied." : status === "failed" ? "Could not copy. Select the reference to copy it manually." : ""}
        </p>
      </details>
    </li>
  )
}


function LiveDispatch({ dispatch }: { dispatch: HistoryRow["liveDispatch"] }) {
  if (dispatch?.status === "pending") return "Live update queued"
  if (dispatch?.status === "unavailable") {
    return <>
      Live update unavailable
      {dispatch.code && <span className="block text-[#9A9A9A]">{relayRecoveryMessage(dispatch.code)}</span>}
    </>
  }
  if (dispatch?.status !== "processed" || dispatch.offeredRecipientCount === undefined) {
    return "Live routing details unavailable"
  }

  return <>{dispatch.offeredRecipientCount} offered a live update · {dispatch.offlineRecipientCount} without an active connection</>
}
