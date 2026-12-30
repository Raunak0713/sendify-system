import { env } from "node:process";
import { Sendify } from "sendify";

type SenderSettings = {
  apiKey?: string;
  projectId?: string;
};

// The published package exposes Sendify at the root. Run this Node-only
// fixture independently of the Convex-backed demo.
export function createSender({
  apiKey,
  projectId,
}: SenderSettings = {
  apiKey: env.DEMO_SDK_API_KEY,
  projectId: env.DEMO_SDK_PROJECT_ID,
}) {
  if (!apiKey?.trim()) throw new Error("Set DEMO_SDK_API_KEY for the SDK fixture.");
  if (!projectId?.trim()) throw new Error("Set DEMO_SDK_PROJECT_ID for the SDK fixture.");

  return new Sendify(apiKey, projectId);
}
