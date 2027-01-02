"use client"

import { Suspense, useState, useEffect, useRef, useCallback } from "react"
import { useQuery, useMutation } from "convex/react"
import { Trash2 } from "lucide-react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { api } from "../../../../../convex/_generated/api"
import type { Id } from "../../../../../convex/_generated/dataModel"
import { CredentialField } from "../../../../../components/CredentialField"
import { DestructiveActionDialog } from "../../../../../components/DestructiveActionDialog"
import { NotificationHistory, RecentNotifications } from "../../../../../components/NotificationHistory"
import { PageBody, PageHeader } from "../../../../../components/PageHeader"
import { ProjectBreadcrumb } from "../../../../../components/ProjectBreadcrumb"
import { ProjectNameForm, type ProjectNameDraft } from "../../../../../components/ProjectNameForm"
import { ProjectNotFound } from "../../../../../components/ProjectNotFound"
import { ProjectSendKey } from "../../../../../components/ProjectSendKey"
import { ProjectSetup } from "../../../../../components/ProjectSetup"
import { StatCard } from "../../../../../components/StatCard"
import { Button } from "../../../../../components/ui/button"
import { Card, CardTitle } from "../../../../../components/ui/card"
import { Skeleton } from "../../../../../components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../../../../components/ui/tabs"
import { useProjectStats } from "../../../../../hooks/use-project-stats"
import { getNotificationBalance } from "../../../../../lib/notification-balance"
import { toastStyles } from "../../../../../lib/toast"

/** Links made before the redesign use the older names. `setup` opens the overview, which holds the test send. */
function readTab(tab: string | null) {
  if (tab === "activity" || tab === "history") return "activity"
  if (tab === "settings" || tab === "general") return "settings"
  return "overview"
}

export default function ProjectPage() {
  return (
    <Suspense fallback={<ProjectLoading />}>
      <ProjectDetails />
    </Suspense>
  )
}

function ProjectLoading() {
  return (
    <PageBody>
      <p role="status" className="sr-only">Loading project…</p>
      <Skeleton className="h-10 w-64 max-w-full" />
      <Skeleton className="h-16 w-96 max-w-full" />
      <Skeleton className="h-14" />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 lg:gap-7">
        {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-36" />)}
      </div>
      <Skeleton className="h-72" />
    </PageBody>
  )
}

function ProjectDetails() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const projectId = params.projectId as Id<"projects">
  const tab = searchParams.get("tab")
  const activeTab = readTab(tab)
  const projectData = useQuery(api.project.getProjectById, { projectId })
  const deleteProject = useMutation(api.project.deleteProject)

  const projectHeading = useRef<HTMLHeadingElement>(null)
  const focusSetupOnArrival = useRef(tab === "setup")
  const testHeading = useRef<HTMLHeadingElement>(null)
  const focusTestOnArrival = useRef(false)
  const attachTestHeading = useCallback((heading: HTMLHeadingElement | null) => {
    testHeading.current = heading
    if (!heading || !focusTestOnArrival.current) return
    focusTestOnArrival.current = false
    heading.focus()
  }, [])
  // Kept here so that an unsaved name survives a visit to another tab.
  const [nameDraft, setNameDraft] = useState<ProjectNameDraft | null>(null)
  const [openDeleteDialog, setOpenDeleteDialog] = useState(false)
  const deleteProjectTrigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!focusSetupOnArrival.current || !projectData) return
    focusSetupOnArrival.current = false
    if (document.activeElement === document.body || document.activeElement?.id === "dashboard-content") {
      projectHeading.current?.focus({ preventScroll: true })
    }
  }, [projectData])

  const selectTab = (nextTab: string) => {
    const nextParams = new URLSearchParams(searchParams.toString())
    nextParams.set("tab", nextTab)
    router.replace(`/dashboard/projects/${projectId}?${nextParams}`, { scroll: false })
  }

  const openTestSend = () => {
    if (testHeading.current) {
      testHeading.current.focus()
      return
    }
    focusTestOnArrival.current = true
    selectTab("setup")
  }

  if (projectData === undefined) return <ProjectLoading />
  if (!projectData) return <ProjectNotFound />

  const { project, sendKey } = projectData

  return (
    <PageBody>
      <ProjectBreadcrumb projectId={projectId} projectName={project.name} />

      <PageHeader
        title={project.name}
        headingRef={projectHeading}
        ruled={false}
        action={(
          // Settings has its own main action, so only one button there is orange.
          <Button asChild size="lg" variant={activeTab === "settings" ? "raised" : "default"}>
            <Link href={`/dashboard/projects/${projectId}/recipients`}>Send notification</Link>
          </Button>
        )}
      />

      <Tabs value={activeTab} onValueChange={selectTab}>
        <TabsList aria-label="Project">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="flex flex-col gap-7">
          <ProjectFigures projectId={projectId} />
          <div className="grid items-start gap-7 xl:grid-cols-[2fr_1fr]">
            <RecentNotifications key={projectId} projectId={projectId} onSendTest={openTestSend} />
            <Card as="section" aria-labelledby="integration-heading" className="space-y-5 p-6">
              <CardTitle id="integration-heading">Integration</CardTitle>
              <CredentialField key={projectId} label="Project ID" value={projectId} />
              <div className="flex flex-wrap gap-x-7 gap-y-1">
                <Button type="button" variant="link" className="min-h-11 px-0" onClick={() => selectTab("settings")}>
                  {sendKey.configured ? "Manage keys" : "Create a send key"}
                </Button>
                <Button asChild variant="link" className="min-h-11 px-0">
                  <a href="https://docs.sendify.100xbuild.com" target="_blank" rel="noreferrer">
                    Documentation<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </Button>
              </div>
            </Card>
          </div>
          <ProjectSetup key={projectId} projectId={projectId} headingRef={attachTestHeading} />
        </TabsContent>

        <TabsContent value="activity">
          <NotificationHistory key={projectId} projectId={projectId} onSendTest={openTestSend} />
        </TabsContent>

        <TabsContent value="settings" className="flex flex-col gap-7">
          <div className="grid gap-7 xl:grid-cols-2">
            <Card as="section" aria-labelledby="general-heading" className="flex flex-col gap-6 p-6 sm:p-7">
              <CardTitle id="general-heading">General</CardTitle>
              <ProjectNameForm
                key={projectId}
                projectId={projectId}
                savedName={project.name}
                draft={nameDraft?.projectId === projectId ? nameDraft : null}
                onDraftChange={setNameDraft}
              />
              <CredentialField key={`project-id-${projectId}`} label="Project ID" value={projectId} />
            </Card>
            <ProjectSendKey key={projectId} projectId={projectId} {...sendKey} />
          </div>

          <Card
            as="section"
            aria-labelledby="delete-project-heading"
            tone="peach"
            className="flex flex-wrap items-center justify-between gap-5 p-6 sm:p-7"
          >
            <div className="min-w-0 flex-1 basis-72">
              <CardTitle id="delete-project-heading">Delete project</CardTitle>
              <p className="mt-2 text-lg font-medium">Removes its recipients and history, and stops its send key.</p>
            </div>
            <Button
              ref={deleteProjectTrigger}
              variant="destructive"
              className="h-12 text-lg"
              onClick={() => setOpenDeleteDialog(true)}
            >
              <Trash2 aria-hidden="true" />
              Delete project
            </Button>
          </Card>
        </TabsContent>
      </Tabs>

      <DestructiveActionDialog
        open={openDeleteDialog}
        title={`Delete project ${project.name}?`}
        description="This permanently deletes the project, its recipients, notification history, and queued notifications. Its send key will stop working."
        actionLabel="Delete project"
        pendingLabel="Deleting project…"
        failureMessage="Could not delete the project. Try again or cancel."
        onConfirm={() => deleteProject({ id: projectId })}
        onClose={() => setOpenDeleteDialog(false)}
        onSuccess={() => {
          toast.success("Project deletion requested", toastStyles.success)
          router.replace("/dashboard/projects#project-list-heading")
        }}
        restoreFocus={(confirmed) => {
          if (!confirmed) deleteProjectTrigger.current?.focus()
        }}
      />
    </PageBody>
  )
}

function ProjectFigures({ projectId }: { projectId: Id<"projects"> }) {
  const { accepted, recipients } = useProjectStats(projectId)
  const owner = useQuery(api.owner.checkExisting, {})

  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 lg:gap-7">
      <StatCard label="Accepted" value={accepted} tone="mint" />
      <StatCard label="Recipients" value={recipients} tone="sky" href={`/dashboard/projects/${projectId}/recipients`} />
      <StatCard label="Remaining" value={owner ? getNotificationBalance(owner).remaining : undefined} tone="lavender" />
    </div>
  )
}
