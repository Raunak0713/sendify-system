import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import { OWNER_DEFAULTS } from "../lib/constants"
import { getNotificationBalance } from "../lib/notification-balance"

export function useBilling() {
  const owner = useQuery(api.owner.checkExisting, {})

  const totalCredits = owner?.totalCredits ?? OWNER_DEFAULTS.TOTAL_CREDITS
  const { allocation, charged, freeCreditsRemaining } = getNotificationBalance(owner ?? null)

  return {
    owner,
    totalCredits,
    usedCredits: totalCredits - freeCreditsRemaining,
    remainingCredits: freeCreditsRemaining,
    totalNotifications: allocation,
    sent: charged,
    isLoading: owner === undefined,
  }
}
