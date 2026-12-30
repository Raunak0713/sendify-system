"use server";

import { fetchMutation } from "convex/nextjs";
import { api } from "../convex/_generated/api";
import { getConvexSessionToken } from "../lib/convex-session";
import { isDemoId } from "../lib/demo-api";
import { getDemoConvexUrl } from "../lib/demo-convex-url";

export async function sendDemoSample() {
  const projectId = process.env.DEMO_FEED_PROJECT_ID;
  const recipientId = process.env.DEMO_FEED_SAMPLE_RECIPIENT_ID;
  if (!isDemoId(projectId) || !isDemoId(recipientId)) {
    return { message: "The sample sender is not configured." };
  }

  try {
    const token = await getConvexSessionToken(recipientId);
    if (!token) return { message: "Sign in as the configured demo owner to send a sample." };

    const { notificationId } = await fetchMutation(api.notification.createNotifications, {
      projectId,
      userIds: [recipientId],
      content: "Your Sendify demo notification.",
    }, { token, url: getDemoConvexUrl() });

    return { message: `Sample accepted. Notification ID: ${notificationId}` };
  } catch {
    return { message: "Could not send the sample. Check project ownership and the demo send limit." };
  }
}
