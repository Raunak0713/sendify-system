import { z } from "zod"
import { MAX_RECIPIENT_ID_LENGTH } from "./constants"

// ─── Create project ──────────────────────────────────
export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(64, "Project name must be 64 characters or less"),
})

// ─── Send notification ───────────────────────────────
function isNotificationActionUrl(value: string) {
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) || /[\s\\]/.test(value)) return false
  try {
    const url = new URL(value)
    return Boolean(url.hostname && !url.username && !url.password)
  } catch {
    return false
  }
}

const notificationFields = {
  content: z.string().trim().min(1, "Notification content is required")
    .max(280, "Content must be 280 characters or less"),
  buttonText: z.string().trim().max(64, "Button text must be 64 characters or less").optional(),
  buttonUrl: z.string().trim().max(512, "Button URL must be 512 characters or less")
    .refine((value) => value === "" || isNotificationActionUrl(value), "Enter an absolute HTTP or HTTPS URL without credentials")
    .optional(),
}

function checkActionPair(
  { buttonText, buttonUrl }: { buttonText?: string; buttonUrl?: string },
  ctx: z.RefinementCtx,
) {
  if (buttonUrl && !buttonText) {
    ctx.addIssue({ code: "custom", path: ["buttonText"], message: "Enter button text for this URL" })
  }
  if (buttonText && !buttonUrl) {
    ctx.addIssue({ code: "custom", path: ["buttonUrl"], message: "Enter a URL for this button" })
  }
}

export const sendNotificationSchema = z.object(notificationFields).superRefine(checkActionPair)

// ─── Update project name ─────────────────────────────
export const updateProjectNameSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(64, "Project name must be 64 characters or less"),
})

// ─── API payloads (server-side) ──────────────────────
export const sendIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

// Cap the submitted array before the writer deduplicates exact external IDs.
export const MAX_SEND_RECIPIENTS = 100

export const sendNotificationsApiSchema = z.object({
  userIds: z.array(z.string().min(1).max(MAX_RECIPIENT_ID_LENGTH).refine((id) => id.trim().length > 0))
    .min(1, "At least one user ID is required").max(MAX_SEND_RECIPIENTS, `Max ${MAX_SEND_RECIPIENTS} users per call`),
  ...notificationFields,
  projectId: z.string().min(1, "Project ID is required").max(128),
}).superRefine(checkActionPair)

export const deleteNotificationsApiSchema = z.object({
  notificationId: z.string().min(1, "notificationId is required").max(128),
})

// ─── Inferred types ──────────────────────────────────
export type CreateProjectInput = z.infer<typeof createProjectSchema>
export type SendNotificationInput = z.infer<typeof sendNotificationSchema>
export type UpdateProjectNameInput = z.infer<typeof updateProjectNameSchema>
