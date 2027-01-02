"use client"

import { useRef, useState, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useMutation } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import type { FunctionReturnType } from "convex/server"
import { Button } from "../../../../components/ui/button"
import { CreateProjectDialog } from "../../../../components/CreateProjectDialog"
import { ArrowRight, Check, Folder, LoaderCircle, Plus, TriangleAlert } from "lucide-react"
import { EmptyState } from "../../../../components/EmptyState"
import { PageBody, PageHeader } from "../../../../components/PageHeader"
import { RelativeTime } from "../../../../components/RelativeTime"
import { Card, projectTone, tones, type Tone } from "../../../../components/ui/card"
import { useProjectStats } from "../../../../hooks/use-project-stats"
import { cn } from "../../../../lib/utils"
import { Skeleton } from "../../../../components/ui/skeleton"

const projectGrid = "grid gap-7 md:grid-cols-2 xl:grid-cols-3"

export default function ProjectsPage() {
  const router = useRouter()
  const projects = useQuery(api.project.getAllProjects, {})
  const deletions = useQuery(api.projectDeletion.getRecent, {}) ?? []

  const [open, setOpen] = useState(false)
  const dialogOpener = useRef<HTMLButtonElement>(null)

  const openCreateDialog = (event: MouseEvent<HTMLButtonElement>) => {
    dialogOpener.current = event.currentTarget
    setOpen(true)
  }

  return (
    <PageBody>
      <PageHeader
        title="Projects"
        headingId="project-list-heading"
        action={<Button size="lg" onClick={openCreateDialog}><Plus aria-hidden="true" />New project</Button>}
      />

      {projects === undefined ? (
        <div className={projectGrid}>
          <p role="status" className="sr-only">Loading your projects…</p>
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-96" />)}
        </div>
      ) : projects.length > 0 ? (
        <div className={projectGrid}>
          {projects.map((project, index) => <ProjectCard key={project._id} project={project} tone={projectTone(index)} />)}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={Folder}
            title="No projects yet"
            description="Create your first project to start sending notifications."
            action={<Button size="lg" onClick={openCreateDialog}><Plus aria-hidden="true" />Create your first project</Button>}
          />
        </Card>
      )}

      {deletions.length > 0 && (
        <Card as="section" aria-labelledby="project-deletions-heading" className="overflow-hidden">
          <h2 id="project-deletions-heading" className="bg-peach px-6 py-3.5 text-lg font-semibold">Project deletions</h2>
          <ul>
            {deletions.map((deletion) => <ProjectDeletionStatus key={deletion._id} deletion={deletion} />)}
          </ul>
        </Card>
      )}

      <CreateProjectDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={(projectId) => router.push(`/dashboard/projects/${projectId}?tab=setup`)}
        restoreFocus={() => dialogOpener.current?.focus()}
      />
    </PageBody>
  )
}

function ProjectCard({ project, tone }: {
  project: FunctionReturnType<typeof api.project.getAllProjects>[number]
  tone: Tone
}) {
  const { accepted, recipients, isLoading, lastSentAt } = useProjectStats(project._id)

  return (
    <Link
      href={`/dashboard/projects/${project._id}`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-box border-2 bg-white shadow-hard"
    >
      <div className={cn("flex items-center justify-between border-b-2 px-6 py-6", tones[tone])}>
        <span className="flex size-15 items-center justify-center rounded-control border-2 bg-cream">
          <Folder aria-hidden="true" className="size-7" />
        </span>
        <ArrowRight aria-hidden="true" className="size-6 transition-transform group-hover:translate-x-1 group-focus-visible:translate-x-1" />
      </div>
      <div className="flex flex-1 flex-col px-6 py-6">
        <h2 className="display text-3xl wrap-anywhere">{project.name}</h2>
        <p className="mt-2 truncate font-mono text-soft">{project._id}</p>
        <div className="mt-auto flex flex-wrap gap-x-9 gap-y-3 pt-6">
          {[["Accepted", accepted], ["Recipients", recipients]].map(([label, value]) => (
            <div key={label}>
              <p className="font-semibold">{label}</p>
              <p className="display mt-1.5 text-4xl">{value ?? "–"}</p>
            </div>
          ))}
        </div>
      </div>
      <p className="border-t-[1.5px] px-6 py-4 font-medium text-soft">
        {lastSentAt ? <>Last sent <RelativeTime time={lastSentAt} /></> : isLoading ? "Loading…" : "Nothing sent yet"}
      </p>
    </Link>
  )
}

function ProjectDeletionStatus({
  deletion,
}: {
  deletion: FunctionReturnType<typeof api.projectDeletion.getRecent>[number]
}) {
  const retry = useMutation(api.projectDeletion.retry)
  const [pending, setPending] = useState(false)
  const [retryError, setRetryError] = useState(false)

  const requestRetry = async () => {
    setPending(true)
    setRetryError(false)
    try {
      await retry({ deletionId: deletion._id })
    } catch {
      setRetryError(true)
    } finally {
      setPending(false)
    }
  }

  const working = deletion.completedAt === undefined && !deletion.lastError

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t-[1.5px] px-6 py-4 text-lg">
      {working
        ? <LoaderCircle aria-hidden="true" className="size-6 shrink-0 animate-spin" />
        : deletion.completedAt !== undefined
          ? <Check aria-hidden="true" className="size-6 shrink-0" />
          : <TriangleAlert aria-hidden="true" className="size-6 shrink-0" />}
      <p role="status" className="flex min-w-0 flex-1 basis-64 flex-wrap justify-between gap-x-6">
        <span className="font-semibold wrap-anywhere">
          {deletion.completedAt !== undefined
            ? "Project deletion completed."
            : deletion.lastError
              ? `Deletion of ${deletion.projectName} will retry automatically.`
              : `Deleting ${deletion.projectName}…`}
        </span>{" "}
        <span className="text-soft">{deletion.recordsRemoved.toLocaleString("en-IN")} records removed.</span>
      </p>
      {deletion.lastError && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void requestRetry()}>
          {pending ? "Requesting retry…" : "Retry now"}
        </Button>
      )}
      {deletion.lastError && retryError && (
        <p role="alert" className="w-full font-semibold text-danger">Could not request a retry. Try again.</p>
      )}
    </li>
  )
}
