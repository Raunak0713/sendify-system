"use server";

import { sendify } from "@/lib/sendify";
import { getVisitor } from "@/lib/visitor";

/** Sends one sample to the visitor who asked for it. */
export async function sendSample() {
  const visitor = await getVisitor();
  if (!visitor) return;
  await sendify.sendNotifications([visitor], "Your order has shipped.");
}
