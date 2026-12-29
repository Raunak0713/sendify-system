import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"

export function useBilling() {
  const owner = useQuery(api.owner.checkExisting, {})

  const totalCredits = owner?.totalCredits ?? 5
  const usedCredits = totalCredits - (owner?.remainingCredits ?? 5)
  const totalNotifications = totalCredits * 100
  const sent = owner?.notificationSent ?? 0

  return {
    owner,
    totalCredits,
    usedCredits,
    remainingCredits: owner?.remainingCredits ?? 5,
    totalNotifications,
    sent,
    isLoading: owner === undefined,
  }
}
