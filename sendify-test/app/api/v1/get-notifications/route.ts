import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import { demoApiError, demoApiSuccess, isDemoId, withDemoSession } from "../../../../lib/demo-api";

export const POST = withDemoSession("Unable to load notifications", async ({ projectId }, token) => {
  if (!isDemoId(projectId)) return demoApiError("INVALID_REQUEST", "projectId is required");

  const notifications = await fetchQuery(api.member.getNotifications, { projectId }, { token });
  return demoApiSuccess({ notifications });
});
