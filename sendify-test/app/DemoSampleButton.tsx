"use client";

import { useConvexAuth } from "convex/react";
import { useActionState, useEffect, useState } from "react";
import { sendDemoSample } from "./send-demo-sample";

export function DemoSampleButton() {
  const { isAuthenticated } = useConvexAuth();
  const [sample, send, sending] = useActionState(sendDemoSample, { message: "", completed: 0 });
  const pending = sending;

  // A failed attempt keeps its key, so a retry returns the same notification.
  const [idempotencyKey, setIdempotencyKey] = useState("");
  useEffect(() => setIdempotencyKey(crypto.randomUUID()), [sample.completed]);

  if (!isAuthenticated) return null;

  return (
    <section aria-label="Sample notification" className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={send}>
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <button
            type="submit"
            disabled={pending || !idempotencyKey}
            className="rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {sending ? "Sending sample…" : "Send a sample to my inbox"}
          </button>
        </form>
      </div>
      {sample.message && <p role="status" aria-label="Sample result" className="break-all text-sm">{sample.message}</p>}
    </section>
  );
}
