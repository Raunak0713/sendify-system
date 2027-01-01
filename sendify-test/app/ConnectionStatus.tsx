"use client";

import { useConvex } from "convex/react";
import { useSyncExternalStore } from "react";

// The pinned Convex client exposes its connection state without change events.
function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, 1_000);
  return () => clearInterval(timer);
}

export function ConnectionStatus() {
  const convex = useConvex();
  const status = useSyncExternalStore(subscribe, () => {
    const { isWebSocketConnected, hasEverConnected, connectionRetries } = convex.connectionState();
    if (isWebSocketConnected) return "Live";
    return hasEverConnected || connectionRetries > 0
      ? "Offline. Updates resume when the demo backend is reachable."
      : "Connecting…";
  }, () => "Connecting…");

  return <p role="status" aria-label="Inbox connection" className="text-sm text-zinc-300">{status}</p>;
}
