"use client";

import { useAuth } from "@clerk/clerk-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Bell, Clock, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ConnectionStatus } from "./ConnectionStatus";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";

export function NotificationFeed({ projectId }: { projectId: string }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { userId } = useAuth();

  if (isLoading) {
    return (
      <div className="space-y-2">
        <p>Loading your demo session…</p>
        <ConnectionStatus />
      </div>
    );
  }
  if (!isAuthenticated || !userId) {
    return <Link href="/sign-in" className="underline">Sign in to view your demo inbox</Link>;
  }

  return <RecipientFeed key={userId} projectId={projectId} />;
}

function getWebUrl(value: string | undefined) {
  if (!value) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

const pageSize = 25;
const maxLoaded = 200;

function RecipientFeed({ projectId }: { projectId: string }) {
  const [limit, setLimit] = useState(pageSize);
  const history = useQuery(api.member.getNotifications, { projectId, limit });
  // Keep the loaded rows on screen while a longer page is on its way.
  const [loaded, setLoaded] = useState(history);
  useEffect(() => {
    if (history) setLoaded(history);
  }, [history]);
  const { notifications, nextCursor } = history ?? loaded ?? {};
  const dismissNotification = useMutation(api.member.dismissNotification);
  const [dismissing, setDismissing] = useState<Id<"notifications"> | null>(null);
  const [dismissError, setDismissError] = useState(false);

  async function dismiss(notificationId: Id<"notifications">) {
    setDismissing(notificationId);
    setDismissError(false);
    try {
      await dismissNotification({ projectId, notificationId });
    } catch {
      setDismissError(true);
    } finally {
      setDismissing(null);
    }
  }

  return (
    <div className="space-y-2">
      <ConnectionStatus />
      <Popover>
        <PopoverTrigger aria-label="Notifications" className="relative rounded-full border border-blue-100 bg-blue-50 p-2 text-blue-600 shadow-lg">
          <Bell className="h-5 w-5" aria-hidden="true" />
          {notifications && notifications.length > 0 && (
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1 text-xs font-semibold text-white">
              {notifications.length > 9 ? "9+" : notifications.length}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="mt-2 w-[min(420px,calc(100vw-3rem))] overflow-hidden rounded-xl border-gray-200 bg-white p-0 shadow-2xl">
          <h1 className="border-b border-gray-200 p-4 font-medium text-gray-800">Notifications</h1>
          <div className="max-h-[350px] min-h-32 overflow-y-auto bg-gray-50 p-3">
            {dismissError && <p role="alert" className="p-2 text-sm text-red-700">Could not dismiss the notification. It is still in your inbox. Check your connection and try again.</p>}
            {!notifications?.length ? (
              <p className="p-4 text-sm text-gray-600">{notifications ? "No notifications yet" : "Loading notifications…"}</p>
            ) : (
              <ul className="space-y-3">
                {notifications.map((item) => {
                  const buttonUrl = getWebUrl(item.buttonUrl);
                  return (
                    <li key={item._id} className="rounded-lg border border-blue-100 bg-white p-4 shadow-sm">
                      <div className="flex items-start gap-2">
                        <p className="min-w-0 flex-1 break-words text-sm text-gray-800">{item.content}</p>
                        <button
                          type="button"
                          aria-label="Dismiss notification"
                          disabled={dismissing !== null}
                          onClick={() => void dismiss(item._id)}
                          className="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-60"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                        <time className="inline-flex items-center gap-1 text-gray-500" dateTime={new Date(item._creationTime).toISOString()}>
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {new Date(item._creationTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </time>
                        {item.buttonText && buttonUrl && (
                          <a href={buttonUrl} className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 font-medium text-blue-700 hover:bg-blue-100">
                            {item.buttonText}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {nextCursor && (limit < maxLoaded ? (
              <button
                type="button"
                disabled={!history}
                onClick={() => setLimit((current) => Math.min(current + pageSize, maxLoaded))}
                className="mt-3 w-full rounded border border-gray-200 bg-white p-2 text-sm text-blue-700 disabled:opacity-60"
              >
                {history ? "Load older notifications" : "Loading older notifications…"}
              </button>
            ) : (
              <p className="mt-3 text-sm text-gray-600">Showing the newest {maxLoaded}. Older ones are available from the demo API.</p>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
