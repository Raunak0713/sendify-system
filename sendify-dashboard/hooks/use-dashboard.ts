import { useQuery } from "convex/react"
import { api } from "../convex/_generated/api"
import { useAuth } from "@clerk/nextjs"

export function useDashboard() {
  const { isLoaded } = useAuth()
  const projects = useQuery(api.project.getAllProjects, {})
  const owner = useQuery(api.owner.checkExisting, {})

  return {
    isLoaded,
    projects,
    owner,
    isLoading: projects === undefined || owner === undefined || !isLoaded,
  }
}
