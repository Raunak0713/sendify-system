"use client"

import { useAuth } from "@clerk/nextjs"
import { useQuery } from "convex/react"
import Link from "next/link"
import { ArrowRight, Layers } from "lucide-react"
import { EmptyState } from "../../../components/EmptyState"
import { PageBody, PageHeader } from "../../../components/PageHeader"
import { RelativeTime } from "../../../components/RelativeTime"
import { StatCard } from "../../../components/StatCard"
import { UsageBar } from "../../../components/UsageBar"
import { Button } from "../../../components/ui/button"
import { Card, CardTitle, projectTone, tones } from "../../../components/ui/card"
import { Skeleton } from "../../../components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table"
import { api } from "../../../convex/_generated/api"
import { useProjectStats } from "../../../hooks/use-project-stats"
import { getNotificationBalance } from "../../../lib/notification-balance"
import { cn } from "../../../lib/utils"
import type { FunctionReturnType } from "convex/server"

const statGrid = "grid gap-5 sm:grid-cols-2 lg:grid-cols-3 lg:gap-7"
const lowerGrid = "grid items-start gap-7 xl:grid-cols-[2fr_1fr]"

export default function DashboardPage() {
  const { isLoaded } = useAuth()
  const projects = useQuery(api.project.getAllProjects, {})
  const owner = useQuery(api.owner.checkExisting, {})

  if (projects === undefined || owner === undefined || !isLoaded) {
    return (
      <PageBody>
        <PageHeader title="Overview" />
        <p role="status" className="sr-only">Loading your overview…</p>
        <div className={statGrid}>
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-36" />)}
        </div>
        <Skeleton className="h-28" />
        <div className={lowerGrid}>
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </PageBody>
    )
  }

  const { allocation, charged, remaining, usagePercent } = getNotificationBalance(owner)
  const projectLimit = owner?.maxProjects ?? 3

  return (
    <PageBody>
      <PageHeader title="Overview" />

      <div className={statGrid}>
        <StatCard label="Projects" value={projects.length} detail={`of ${projectLimit.toLocaleString("en-IN")} allowed`} tone="mint" />
        <StatCard label="Used" value={charged} detail={`of ${allocation.toLocaleString("en-IN")}`} tone="sky" />
        <StatCard label="Remaining" value={remaining} tone="lavender" />
      </div>

      <Card tone="cream" className="px-6 py-6 sm:px-7">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-lg">
          <h2 className="font-semibold">Notification usage</h2>
          <p className="font-medium">{Math.floor(usagePercent)}% used</p>
        </div>
        <UsageBar percent={usagePercent} />
      </Card>

      <div className={lowerGrid}>
        <Card as="section" aria-labelledby="your-projects-heading" className="overflow-hidden">
          {projects.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No projects yet"
              description="Create your first project to start sending notifications."
              action={<Button asChild><Link href="/dashboard/projects">Go to projects</Link></Button>}
            />
          ) : (
            <>
              <CardTitle id="your-projects-heading" className="px-5 pt-6 pb-5 sm:px-6">Your projects</CardTitle>
              <Table className="max-sm:[&_:is(td,th)]:pr-1 max-sm:[&_:is(td,th):not(:first-child)]:pl-2">
                <TableHeader>
                  <TableRow>
                    <TableHead>Project</TableHead>
                    <TableHead>Accepted</TableHead>
                    <TableHead>Last sent</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {projects.map((project, index) => <ProjectRow key={project._id} project={project} index={index} />)}
                </TableBody>
              </Table>
            </>
          )}
        </Card>

        <Card as="section" aria-labelledby="quick-actions-heading" className="flex flex-col gap-4 p-6">
          <CardTitle id="quick-actions-heading" className="mb-2">Quick actions</CardTitle>
          <Button asChild className="h-12 text-lg"><Link href="/dashboard/playground">Send a test</Link></Button>
          <Button asChild variant="outline" className="h-12 justify-between text-lg">
            <Link href="/dashboard/projects">Manage projects<ArrowRight aria-hidden="true" /></Link>
          </Button>
          <Button asChild variant="outline" className="h-12 justify-between text-lg">
            <Link href="/dashboard/billing">View billing<ArrowRight aria-hidden="true" /></Link>
          </Button>
        </Card>
      </div>
    </PageBody>
  )
}

function ProjectRow({ project, index }: {
  project: FunctionReturnType<typeof api.project.getAllProjects>[number]
  index: number
}) {
  const { accepted, isLoading, lastSentAt } = useProjectStats(project._id)

  return (
    <TableRow>
      <TableCell className="w-1/2">
        <span className="flex items-center gap-3.5">
          <span aria-hidden="true" className={cn("size-5 shrink-0 rounded-md border-2 max-sm:hidden", tones[projectTone(index)])} />
          <Link href={`/dashboard/projects/${project._id}`} className="min-w-16 rounded-sm py-1 font-semibold wrap-anywhere sm:text-lg hover:underline hover:underline-offset-4">
            {project.name}
          </Link>
        </span>
      </TableCell>
      <TableCell className="font-medium sm:text-lg">{accepted ?? "–"}</TableCell>
      <TableCell className="font-medium sm:text-lg">
        {lastSentAt ? <RelativeTime time={lastSentAt} /> : isLoading ? "–" : "Never"}
      </TableCell>
    </TableRow>
  )
}
