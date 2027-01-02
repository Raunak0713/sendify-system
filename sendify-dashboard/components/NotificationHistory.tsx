"use client"

import { relayRecoveryMessage } from "@/lib/relay-publication"
import { useRef, useState, type FormEvent } from "react"
import { usePaginatedQuery, useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { Skeleton } from "./ui/skeleton"
import { Bell, ChevronDown, Search } from "lucide-react"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { Card, CardTitle } from "./ui/card"
import { FieldError, FieldLabel } from "./ui/field"
import { Input } from "./ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table"
import { HISTORY_PAGE_SIZE } from "../lib/history-pagination"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"
import { cn } from "../lib/utils"
import { EmptyState } from "./EmptyState"
import { ErrorBoundary } from "./ErrorBoundary"
import { RelativeTime } from "./RelativeTime"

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

  const hasFilter = Object.values(draft).some(Boolean) || Object.values(filter).some((value) => value !== undefined)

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
    <section aria-label="Notification history" className="space-y-7">
      <form
        aria-label="Filter notification history"
        onSubmit={applyFilter}
        className="grid items-end gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-[13rem_13rem_1fr_auto]"
      >
        <div className="min-w-0">
          <FieldLabel htmlFor="history-from">From date</FieldLabel>
          <Input id="history-from" type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </div>
        <div className="min-w-0">
          <FieldLabel htmlFor="history-through">Through date</FieldLabel>
          <Input
            id="history-through"
            type="date"
            value={draft.through}
            aria-invalid={invalidRange}
            aria-describedby={invalidRange ? "history-date-error" : undefined}
            onChange={(event) => setDraft({ ...draft, through: event.target.value })}
          />
        </div>
        <div className="min-w-0 sm:max-xl:col-span-2">
          <FieldLabel htmlFor="history-reference">Notification reference</FieldLabel>
          <div className="relative">
            <Input
              id="history-reference"
              type="search"
              value={draft.reference}
              maxLength={128}
              placeholder="Search"
              onChange={(event) => setDraft({ ...draft, reference: event.target.value })}
              className="pr-12 [&::-webkit-search-cancel-button]:hidden"
            />
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-soft" />
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="outline" className="h-12 px-6">Apply filters</Button>
          {hasFilter && (
            <Button type="button" variant="ghost" className="h-12" onClick={() => { setDraft(emptyDraft); setFilter({}) }}>
              Clear filters
            </Button>
          )}
        </div>
        {invalidRange && (
          <FieldError role="alert" id="history-date-error" className="mt-0 sm:col-span-full">
            Through date must be on or after From date.
          </FieldError>
        )}
      </form>
      <div ref={resultsRegion} role="region" aria-label="History results" tabIndex={-1}>
        <ErrorBoundary
          key={JSON.stringify([filter, retry])}
          fallback={(
            <Card tone="peach" className="space-y-4 p-6">
              <p role="alert" className="text-lg font-semibold">
                Could not load notification history for this project. Try again.
              </p>
              <Button variant="outline" onClick={() => {
                resultsRegion.current?.focus()
                setRetry((attempt) => attempt + 1)
              }}>
                Retry history
              </Button>
            </Card>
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
      <div className="space-y-4">
        <p role="status" aria-label="Loading notification history" className="text-lg">
          Loading notification history…
        </p>
        <Skeleton aria-hidden="true" className="h-64" />
      </div>
    )
  }

  if (notifications.length === 0 && (reference || status === "Exhausted")) {
    return (
      <Card>
        <EmptyState
          icon={Bell}
          title={filtered ? "No matching notifications" : "No notifications yet"}
          description={filtered
            ? "Change the dates or notification reference and try again."
            : "Notifications accepted for this project will appear here."}
          action={!filtered && <Button variant="outline" onClick={onSendTest}>Go to test send</Button>}
        />
      </Card>
    )
  }

  return (
    <>
      <Card className="overflow-hidden">
        {/* Each row repeats its labels for screen readers and small screens. */}
        <div aria-hidden="true" className={cn(rowGrid, "hidden bg-peach py-3.5 font-semibold md:grid")}>
          <span>Notification</span><span>Recipients</span><span>Status</span><span>Time</span>
        </div>
        <ul>
          {notifications.map((notification) => <HistoryItem key={notification._id} notification={notification} />)}
        </ul>
      </Card>
      {!reference && (status !== "Exhausted" || requestedMore) && (
        <div className="mt-6 flex justify-center">
          <Button
            variant="outline"
            className="h-auto min-h-12 whitespace-normal"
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
    </>
  )
}

const rowGrid = "grid-cols-[1fr_7rem_8rem_10.5rem] items-center gap-x-4 px-6"

function HistoryItem({ notification: n }: { notification: HistoryRow }) {
  const { copy, status } = useCopyToClipboard()
  const copyReference = n.supportReference ?? n._id
  const count = n.acceptedRecipientCount

  return (
    <li className="md:border-t-[1.5px] max-md:not-first:border-t-[1.5px]">
      <details className="group open:bg-mint">
        <summary className={cn(rowGrid, "relative flex list-none flex-wrap gap-y-2 py-4 pr-14 text-lg font-medium -outline-offset-4 md:grid md:pr-6 [&::-webkit-details-marker]:hidden")}>
          <span className="line-clamp-2 w-full wrap-anywhere group-open:line-clamp-none">{n.content}</span>
          <span>
            {count === undefined
              ? <><span aria-hidden="true" className="max-md:hidden">–</span><span className="md:sr-only">Recipient count unavailable</span></>
              : <>{count}<span className="md:sr-only"> {count === 1 ? "recipient" : "recipients"}</span></>}
          </span>
          <Badge className="group-open:bg-white">{statusLabel(n)}</Badge>
          <RelativeTime time={n._creationTime} />
          <ChevronDown aria-hidden="true" className="absolute top-5 right-5 size-6 transition-transform group-open:rotate-180" />
        </summary>
        <div className="px-4 pb-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-5 rounded-box border-2 bg-cream p-5">
            <dl className="flex min-w-0 flex-1 basis-[min(100%,18rem)] flex-wrap gap-x-10 gap-y-4 [&_dd]:font-semibold [&_dd]:wrap-anywhere [&>div]:min-w-0 [&_dt]:text-soft">
              <div>
                <dt>Live update</dt>
                <dd><LiveDispatch dispatch={n.liveDispatch} /></dd>
              </div>
              {n.buttonText && (
                <div>
                  <dt>Button</dt>
                  <dd>{n.buttonText}</dd>
                </div>
              )}
              <div>
                <dt>Accepted at</dt>
                <dd>{new Date(n._creationTime).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd>
              </div>
              <div>
                <dt>Reference</dt>
                <dd className="font-mono">{n._id}</dd>
              </div>
              {n.supportReference && (
                <div>
                  <dt>Support reference</dt>
                  <dd className="font-mono">{n.supportReference}</dd>
                </div>
              )}
            </dl>
            <div>
              <Button variant="outline" size="sm" aria-disabled={status === "pending"} onClick={() => void copy(copyReference)}>
                {n.supportReference ? "Copy support reference" : "Copy reference"}
              </Button>
              <p role="status" className="not-empty:mt-2">
                {status === "copied" ? "Reference copied." : status === "failed" ? "Could not copy. Select the reference to copy it manually." : ""}
              </p>
            </div>
          </div>
        </div>
      </details>
    </li>
  )
}

/** The latest few notifications, for the project's overview. */
export function RecentNotifications({ projectId, onSendTest }: {
  projectId: Id<"projects">
  onSendTest: () => void
}) {
  const { results, status } = usePaginatedQuery(
    api.notification.getNotificationPageByProject, { projectId }, { initialNumItems: 5 },
  )

  return (
    <Card as="section" aria-labelledby="recent-notifications-heading" className="overflow-hidden">
      {status === "Exhausted" && results.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No notifications yet"
          description="Notifications accepted for this project will appear here."
          action={<Button variant="outline" onClick={onSendTest}>Go to test send</Button>}
        />
      ) : (
        <>
          <CardTitle id="recent-notifications-heading" className="px-5 pt-6 pb-5 sm:px-6">Recent notifications</CardTitle>
          {status === "LoadingFirstPage" ? (
            <p role="status" className="border-t-[1.5px] px-6 py-8 text-lg">Loading notifications…</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow><TableHead>Notification</TableHead><TableHead className="max-sm:hidden">Status</TableHead><TableHead>Time</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {results.slice(0, 5).map((notification) => (
                  <TableRow key={notification._id}>
                    <TableCell className="font-medium sm:min-w-48 sm:text-lg">
                      <span className="line-clamp-2 wrap-anywhere">{notification.content}</span>
                    </TableCell>
                    <TableCell className="max-sm:hidden"><Badge>{statusLabel(notification)}</Badge></TableCell>
                    <TableCell className="font-medium whitespace-nowrap sm:text-lg"><RelativeTime time={notification._creationTime} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </Card>
  )
}

function statusLabel(notification: HistoryRow) {
  return notification.acceptedRecipientCount === undefined ? "Recorded" : "Accepted"
}

function LiveDispatch({ dispatch }: { dispatch: HistoryRow["liveDispatch"] }) {
  if (dispatch?.status === "pending") return "Live update queued"
  if (dispatch?.status === "unavailable") {
    return <>
      Live update unavailable
      {dispatch.code && <span className="block font-normal text-soft">{relayRecoveryMessage(dispatch.code)}</span>}
    </>
  }
  if (dispatch?.status !== "processed" || dispatch.offeredRecipientCount === undefined) {
    return "Live routing details unavailable"
  }

  return <>{dispatch.offeredRecipientCount} offered, {dispatch.offlineRecipientCount} offline</>
}
