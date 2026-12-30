import { fetchMutation } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import { demoApiError, demoApiSuccess, isDemoId, withDemoSession } from "../../../../lib/demo-api";
import { getDemoConvexUrl } from "../../../../lib/demo-convex-url";

export const POST = withDemoSession("Unable to dismiss notification", async ({ projectId, notificationId }, token) => {
  if (!isDemoId(projectId) || !isDemoId(notificationId)) {
    return demoApiError("INVALID_REQUEST", "projectId and notificationId are required");
  }

  await fetchMutation(api.member.dismissNotification, { projectId, notificationId }, { token, url: getDemoConvexUrl() });
  return demoApiSuccess({});
});
