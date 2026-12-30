import { z } from "zod"

// ─── Create project ──────────────────────────────────
export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(64, "Project name must be 64 characters or less"),
})

// ─── Send notification ───────────────────────────────
export const sendNotificationSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "Notification content is required")
    .max(280, "Content must be 280 characters or less"),
  buttonText: z.string().trim().max(64, "Button text too long").optional().or(z.literal("")),
  buttonUrl: z.string().url("Invalid URL").max(512).optional().or(z.literal("")),
})

// ─── Update project name ─────────────────────────────
export const updateProjectNameSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(64, "Project name must be 64 characters or less"),
})

// ─── API payloads (server-side) ──────────────────────
export const sendIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

export const MAX_SEND_RECIPIENTS = 100

export const sendNotificationsApiSchema = z.object({
  userIds: z.array(z.string().min(1).max(256).refine((id) => id.trim().length > 0))
    .min(1, "At least one user ID is required").max(MAX_SEND_RECIPIENTS, `Max ${MAX_SEND_RECIPIENTS} users per call`),
  content: z.string().trim().min(1).max(280),
  buttonText: z.string().trim().max(64).optional().or(z.literal("")),
  buttonUrl: z.string().url().max(512).optional().or(z.literal("")),
  projectId: z.string().min(1, "Project ID is required").max(128),
})

export const deleteNotificationsApiSchema = z.object({
  notificationId: z.string().min(1, "notificationId is required").max(128),
})

// ─── Inferred types ──────────────────────────────────
export type CreateProjectInput = z.infer<typeof createProjectSchema>
export type SendNotificationInput = z.infer<typeof sendNotificationSchema>
export type UpdateProjectNameInput = z.infer<typeof updateProjectNameSchema>
