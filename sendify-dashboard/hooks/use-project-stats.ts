import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"

/** Display-ready totals for one project. Each is undefined while it loads. */
export function useProjectStats(projectId: Id<"projects">) {
  const stats = useQuery(api.project.getProjectStats, { projectId })
  const format = (count: number, partial: boolean) => `${count.toLocaleString("en-IN")}${partial ? "+" : ""}`

  return {
    isLoading: stats === undefined,
    accepted: stats ? format(stats.accepted, stats.acceptedIsPartial) : undefined,
    recipients: stats ? format(stats.recipients, stats.recipientsIsPartial) : undefined,
    lastSentAt: stats?.lastSentAt,
  }
}
