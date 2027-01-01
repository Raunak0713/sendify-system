import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import { demoApiError, demoApiSuccess, isDemoId, withDemoSession } from "../../../../lib/demo-api";
import { getDemoConvexUrl } from "../../../../lib/demo-convex-url";

export const POST = withDemoSession("Unable to load notifications", async ({ projectId, cursor, limit }, token) => {
  if (!isDemoId(projectId)) return demoApiError("INVALID_REQUEST", "projectId is required");
  if ((cursor !== undefined && !isDemoId(cursor)) || (limit !== undefined && typeof limit !== "number")) {
    return demoApiError("INVALID_REQUEST", "Invalid history cursor or limit");
  }

  const input = {
    projectId,
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit }),
  };
  const history = await fetchQuery(api.member.getNotifications, input, { token, url: getDemoConvexUrl() });
  return demoApiSuccess(history);
});
