"use client"

import { usePaginatedQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { Skeleton } from "./ui/skeleton"
import { Bell, Calendar } from "lucide-react"
import { Button } from "./ui/button"
import { HISTORY_PAGE_SIZE } from "../lib/history-pagination"

export function NotificationHistory({ projectId }: { projectId: Id<"projects"> }) {
  const { results: notifications, status, loadMore } = usePaginatedQuery(
    api.notification.getNotificationPageByProject, { projectId }, { initialNumItems: HISTORY_PAGE_SIZE },
  )

  if (status === "LoadingFirstPage") {
    return (
      <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 p-6 space-y-4">
        {[...Array(3)].map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-xl bg-white/5" />
        ))}
      </div>
    )
  }

  if (notifications.length === 0 && status === "Exhausted") {
    return (
      <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 p-12 flex flex-col items-center text-center">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-4">
          <Bell className="w-6 h-6 text-[#FFA500]" />
        </div>
        <p className="text-white font-medium mb-1">No notifications yet</p>
        <p className="text-sm text-[#9A9A9A] max-w-sm">
          Notifications sent to this project will appear here.
        </p>
      </div>
    )
  }

  return (
    <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 overflow-hidden">
      <div className="divide-y divide-white/5">
        {notifications.map((n) => (
          <div key={n._id} className="p-5 hover:bg-white/[0.02] transition-colors">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-white">{n.content}</p>
                <div className="flex items-center gap-3 mt-2 text-xs text-[#9A9A9A]">
                  <span className="flex items-center gap-1">
                    <Calendar size={11} />
                    {new Date(n._creationTime).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {n.acceptedRecipientCount !== undefined ? (
                    <span>{n.acceptedRecipientCount} accepted recipient{n.acceptedRecipientCount !== 1 ? "s" : ""}</span>
                  ) : n.recipientCount !== undefined ? (
                    <span>{n.recipientCount} current recipient association{n.recipientCount !== 1 ? "s" : ""}</span>
                  ) : null}
                  {n.buttonText && <span>Has button</span>}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div className="border-t border-white/5 p-4">
          <Button variant="outline" disabled={status === "LoadingMore"} onClick={() => loadMore(HISTORY_PAGE_SIZE)}>
            {status === "LoadingMore" ? "Loading…" : "Load older notifications"}
          </Button>
        </div>
      )}
    </div>
  )
}
