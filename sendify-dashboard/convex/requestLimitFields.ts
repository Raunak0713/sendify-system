import { v } from "convex/values"

export const billingOperation = v.union(v.literal("CREATE_ORDER"), v.literal("VERIFY_PAYMENT"))

export const requestOperation = v.union(
  v.literal("SEND_NOTIFICATIONS"),
  v.literal("GET_NOTIFICATIONS"),
  v.literal("DELETE_NOTIFICATIONS"),
  v.literal("CREATE_RECIPIENT_SESSION"),
  billingOperation,
)
