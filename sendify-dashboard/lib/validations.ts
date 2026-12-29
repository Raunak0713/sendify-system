import { z } from "zod"
import type { Id } from "../convex/_generated/dataModel"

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
export const sendNotificationsApiSchema = z.object({
  userIds: z.array(z.string()).min(1, "At least one user ID is required").max(100, "Max 100 users per call"),
  content: z.string().trim().min(1).max(280),
  buttonText: z.string().trim().max(64).optional().or(z.literal("")),
  buttonUrl: z.string().url().max(512).optional().or(z.literal("")),
  projectId: z.string().min(1, "Project ID is required"),
  apiKey: z.string().optional(),
})

export const getNotificationsApiSchema = z.object({
  developerUserId: z.string().min(1, "developerUserId is required"),
  apiKey: z.string().optional(),
})

export const deleteNotificationsApiSchema = z.object({
  notificationId: z.string().min(1, "notificationId is required"),
  developerUserId: z.string().min(1, "developerUserId is required"),
})

// ─── Inferred types ──────────────────────────────────
export type CreateProjectInput = z.infer<typeof createProjectSchema>
export type SendNotificationInput = z.infer<typeof sendNotificationSchema>
export type UpdateProjectNameInput = z.infer<typeof updateProjectNameSchema>
