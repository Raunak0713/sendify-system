import type { Id } from "../convex/_generated/dataModel"

export function getProjectSetupRecipient(projectId: Id<"projects">) {
  return `sendify-setup-test-${projectId}`
}
