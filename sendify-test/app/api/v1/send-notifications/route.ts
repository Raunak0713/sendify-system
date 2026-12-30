import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import { parseDemoSendInput } from "../../../../convex/demoSendInput";
import { demoApiError, demoApiSuccess, withDemoSession } from "../../../../lib/demo-api";
import { getDemoConvexUrl } from "../../../../lib/demo-convex-url";

export const POST = withDemoSession("Unable to accept notification", async (body, token) => {
  const input = parseDemoSendInput(body);
  if (!input) return demoApiError("INVALID_REQUEST", "Invalid send request");

  const { notificationId } = await fetchMutation(api.notification.createNotifications, input, { token, url: getDemoConvexUrl() });
  return demoApiSuccess({ notificationId });
});
