"use client";

import { useAuth } from "@clerk/clerk-react";
import { useConvexAuth, useQuery } from "convex/react";
import { Bell, Clock, ExternalLink } from "lucide-react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";

export function NotificationFeed({ projectId }: { projectId: string }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { userId } = useAuth();

  if (isLoading) return <p>Loading your demo session…</p>;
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

function RecipientFeed({ projectId }: { projectId: string }) {
  const notifications = useQuery(api.member.getNotifications, { projectId });

  return (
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
          {!notifications?.length ? (
            <p className="p-4 text-sm text-gray-600">{notifications ? "No notifications yet" : "Loading notifications…"}</p>
          ) : (
            <ul className="space-y-3">
              {notifications.map((item) => {
                const buttonUrl = getWebUrl(item.buttonUrl);
                return (
                  <li key={item._id} className="rounded-lg border border-blue-100 bg-white p-4 shadow-sm">
                    <p className="break-words text-sm text-gray-800">{item.content}</p>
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
        </div>
      </PopoverContent>
    </Popover>
  );
}
