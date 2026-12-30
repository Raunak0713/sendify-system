import { cronJobs } from "convex/server"
import { internal } from "./_generated/api"

const crons = cronJobs()

crons.interval("apply notification retention", { minutes: 1 }, internal.retention.sweep)

crons.interval("recover notification dispatch", { minutes: 1 }, internal.outbox.recoverPending)

crons.interval("recover project deletion", { minutes: 1 }, internal.projectDeletion.recoverPending)

crons.interval("expire API request budgets", { minutes: 1 }, internal.requestLimits.deleteExpired)

export default crons
