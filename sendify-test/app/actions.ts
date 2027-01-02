"use server";

import { SendifySendError } from "sendify/server";
import { sendify } from "@/lib/sendify";
import { getVisitor } from "@/lib/visitor";

export type SendResult = { sent: boolean; message: string };

/** Sends one notification to the visitor who asked for it. The browser can't choose another recipient. */
export async function sendSample(content: string, idempotencyKey: string): Promise<SendResult> {
  const visitor = await getVisitor();
  if (!visitor) return { sent: false, message: "Reload the page, then send again." };

  try {
    await sendify.sendNotifications([visitor], content, undefined, undefined, { idempotencyKey });
    return { sent: true, message: "Sent. Open the bell to read it." };
  } catch (error) {
    const rejected = error instanceof SendifySendError && error.retry === "never";
    return {
      sent: false,
      message: rejected
        ? "The sandbox refused this message. Change it, then send again."
        : "Couldn't reach the sandbox. Your message is still here, and sending again won't deliver it twice.",
    };
  }
}
