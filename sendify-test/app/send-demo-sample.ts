"use server";

import { fetchMutation } from "convex/nextjs";
import { api } from "../convex/_generated/api";
import { getConvexSessionToken } from "../lib/convex-session";
import { isDemoId } from "../lib/demo-api";
import { getDemoConvexUrl } from "../lib/demo-convex-url";

export type DemoActionState = { message: string; completed: number };

export async function sendDemoSample(previous: DemoActionState, form: FormData): Promise<DemoActionState> {
  const completed = previous.completed;
  const projectId = process.env.DEMO_FEED_PROJECT_ID;
  const recipientId = process.env.DEMO_FEED_SAMPLE_RECIPIENT_ID;
  if (!isDemoId(projectId) || !isDemoId(recipientId)) {
    return { message: "The sample sender is not configured.", completed };
  }

  const idempotencyKey = form.get("idempotencyKey");
  if (typeof idempotencyKey !== "string" || !idempotencyKey) {
    return { message: "Reload the page before sending a sample.", completed };
  }

  try {
    const token = await getConvexSessionToken(recipientId);
    if (!token) return { message: "Sign in as the configured demo owner to send a sample.", completed };

    const { notificationId } = await fetchMutation(api.notification.createNotifications, {
      projectId,
      userIds: [recipientId],
      content: "Your Sendify demo notification.",
      idempotencyKey,
    }, { token, url: getDemoConvexUrl() });

    return { message: `Sample accepted. Notification ID: ${notificationId}`, completed: completed + 1 };
  } catch {
    return {
      message: "Could not confirm the sample. Trying again won't send it twice. If it keeps failing, check project ownership and the demo send limit.",
      completed,
    };
  }
}

export async function resetDemoInbox(previous: DemoActionState): Promise<DemoActionState> {
  const completed = previous.completed;
  const projectId = process.env.DEMO_FEED_PROJECT_ID;
  const recipientId = process.env.DEMO_FEED_SAMPLE_RECIPIENT_ID;
  if (!isDemoId(projectId) || !isDemoId(recipientId)) {
    return { message: "The sample sender is not configured.", completed };
  }

  try {
    const token = await getConvexSessionToken(recipientId);
    if (!token) return { message: "Sign in as the configured demo owner to reset the inbox.", completed };

    const options = { token, url: getDemoConvexUrl() };
    for (let batch = 0; batch < 10; batch++) {
      const { done } = await fetchMutation(api.member.resetInbox, { projectId }, options);
      if (done) return { message: "Your demo inbox is empty.", completed: completed + 1 };
    }
    return { message: "Some notifications remain. Reset again to clear them.", completed };
  } catch {
    return { message: "Could not reset the inbox. Try again.", completed };
  }
}
