import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("delete expired demo data", { hours: 1 }, internal.retention.sweep, {});

export default crons;
