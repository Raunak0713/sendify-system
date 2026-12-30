"use client";

import { useConvexAuth } from "convex/react";
import { useActionState } from "react";
import { sendDemoSample } from "./send-demo-sample";

export function DemoSampleButton() {
  const { isAuthenticated } = useConvexAuth();
  const [state, send, pending] = useActionState(sendDemoSample, { message: "" });

  if (!isAuthenticated) return null;

  return (
    <form action={send} className="space-y-2">
      <button
        type="submit"
        disabled={pending}
        className="rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {pending ? "Sending sample…" : "Send a sample to my inbox"}
      </button>
      {state.message && <p role="status" className="break-all text-sm">{state.message}</p>}
    </form>
  );
}
