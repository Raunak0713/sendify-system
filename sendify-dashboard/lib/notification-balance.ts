import { NOTIFICATIONS_PER_CREDIT, OWNER_DEFAULTS } from "./constants"

type NotificationAllowance = {
  totalCredits: number
  totalPurchasedNotifications?: number
  notificationSent?: number
}

export function getNotificationBalance(owner: NotificationAllowance | null) {
  const totalCredits = owner?.totalCredits ?? OWNER_DEFAULTS.TOTAL_CREDITS
  const freeAllocation = totalCredits * NOTIFICATIONS_PER_CREDIT
  const purchasedAllocation = owner?.totalPurchasedNotifications ?? 0
  const allocation = freeAllocation + purchasedAllocation
  const charged = owner?.notificationSent ?? 0
  const remaining = Math.max(allocation - charged, 0)
  const freeRemaining = Math.min(remaining, Math.max(freeAllocation - charged, 0))
  const purchasedRemaining = remaining - freeRemaining
  const freeCreditsRemaining = Math.ceil(freeRemaining / NOTIFICATIONS_PER_CREDIT)
  const usagePercent = allocation > 0 ? Math.min((charged / allocation) * 100, 100) : 0

  return { allocation, charged, remaining, usagePercent, freeRemaining, purchasedRemaining, freeCreditsRemaining }
}
