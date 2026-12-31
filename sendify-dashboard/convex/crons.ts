import { cronJobs } from "convex/server"
import { internal } from "./_generated/api"

const crons = cronJobs()

crons.interval("delete inactive users", { hours: 720 }, internal.member.deleteInactiveUsers)

crons.interval("recover notification dispatch", { minutes: 1 }, internal.outbox.recoverPending)

crons.interval("recover project deletion", { minutes: 1 }, internal.projectDeletion.recoverPending)

export default crons
