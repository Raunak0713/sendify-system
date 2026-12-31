"use client"

import { Suspense, useState, useEffect, useRef, useCallback } from "react"
import { useQuery, useMutation, usePaginatedQuery } from "convex/react"
import { api } from "../../../../../convex/_generated/api"
import { Button } from "../../../../../components/ui/button"
import { Input } from "../../../../../components/ui/input"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../../../../components/ui/tabs"
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "../../../../../components/ui/table"
import { DestructiveActionDialog } from "../../../../../components/DestructiveActionDialog"
import {
  Trash2,
  Rocket,
  BookOpen,
  FileCode,
  Users,
  Settings,
  AlertTriangle,
  Loader2,
  ArrowLeft,
  Bell,
} from "lucide-react"
import { Skeleton } from "../../../../../components/ui/skeleton"
import { toast } from "sonner"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Id } from "../../../../../convex/_generated/dataModel"
import { toastStyles } from "../../../../../lib/toast"
import { updateProjectNameSchema } from "../../../../../lib/validations"
import { CredentialField } from "../../../../../components/CredentialField"
import { ProjectSendKey } from "../../../../../components/ProjectSendKey"
import { ProjectSetup } from "../../../../../components/ProjectSetup"
import { NotificationHistory } from "../../../../../components/NotificationHistory"
import { ProjectNotificationComposer, type ComposerTarget } from "../../../../../components/ProjectNotificationComposer"

export default function ProjectPage() {
  return (
    <Suspense fallback={<div className="p-6 lg:p-8"><Skeleton className="h-9 w-48 bg-white/5" /></div>}>
      <ProjectDetails />
    </Suspense>
  )
}

function ProjectDetails() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const projectId = params.projectId as Id<"projects">
  const tab = searchParams.get("tab")
  const activeTab = tab === "setup" || tab === "general" || tab === "history" ? tab : "members"
  const projectData = useQuery(api.project.getProjectById, { projectId })
  const updateProjectName = useMutation(api.project.changeProjectName)
  const deleteProject = useMutation(api.project.deleteProject)
  const deleteMember = useMutation(api.member.deleteMember)

  const projectHeading = useRef<HTMLHeadingElement>(null)
  const focusSetupOnArrival = useRef(activeTab === "setup")
  const focusTestOnArrival = useRef(false)
  const focusTestHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading || !focusTestOnArrival.current) return
    focusTestOnArrival.current = false
    heading.focus()
  }, [])
  const projectName = projectData?.project?.name ?? ""
  const [newName, setNewName] = useState(projectName)
  const [openDeleteDialog, setOpenDeleteDialog] = useState(false)
  const [memberToDelete, setMemberToDelete] = useState<{ id: Id<"members">; userId: string } | null>(null)
  const deleteProjectTrigger = useRef<HTMLButtonElement>(null)
  const removeMemberTrigger = useRef<HTMLButtonElement>(null)
  const membersTab = useRef<HTMLButtonElement>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [composerTarget, setComposerTarget] = useState<ComposerTarget | null>(null)
  const composerOpener = useRef<HTMLButtonElement>(null)
  const [bulkAcceptance, setBulkAcceptance] = useState<{ projectId: string; count: number } | null>(null)

  const membersTabActive = activeTab === "members" && !!projectData
  const {
    results: members, status: membersStatus, loadMore: loadMoreMembers,
  } = usePaginatedQuery(api.project.getProjectMembers, membersTabActive ? { projectId } : "skip", { initialNumItems: 50 })
  const bulkAudience = useQuery(api.project.getProjectBulkAudience, membersTabActive ? { projectId } : "skip")

  useEffect(() => {
    if (!focusSetupOnArrival.current || !projectData) return
    focusSetupOnArrival.current = false
    if (document.activeElement === document.body || document.activeElement?.id === "dashboard-content") {
      projectHeading.current?.focus({ preventScroll: true })
    }
  }, [projectData])

  // Sync local name state when project data loads
  useEffect(() => {
    if (projectName) setNewName(projectName)
  }, [projectName])

  // ── Handlers ──────────────────────────────────────

  const handleUpdateName = async () => {
    const result = updateProjectNameSchema.safeParse({ name: newName })
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "Invalid input", toastStyles.error)
      return
    }
    setIsUpdating(true)
    try {
      await updateProjectName({ id: projectId, name: result.data.name })
      toast.success("Project name updated", toastStyles.success)
    } catch {
      toast.error("Failed to update project name", toastStyles.error)
    } finally {
      setIsUpdating(false)
    }
  }

  const selectTab = (nextTab: string) => {
    const nextParams = new URLSearchParams(searchParams.toString())
    nextParams.set("tab", nextTab)
    router.replace(`/dashboard/projects/${projectId}?${nextParams}`, { scroll: false })
  }

  const openComposer = (target: ComposerTarget, opener: HTMLButtonElement) => {
    composerOpener.current = opener
    setComposerTarget(target)
  }

  // ── Loading state ─────────────────────────────────

  if (projectData === undefined) {
    return (
      <div className="p-6 lg:p-8">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Back link skeleton */}
          <Skeleton className="h-4 w-28 rounded-lg bg-white/5" />
          {/* Header skeleton */}
          <div className="animate-fade-in">
            <Skeleton className="h-9 w-48 rounded-lg bg-white/5" />
            <Skeleton className="h-5 w-52 rounded-lg bg-white/5 mt-1" />
          </div>
          {/* Credentials panel skeleton */}
          <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06]">
            <Skeleton className="h-5 w-44 rounded-lg bg-white/5 mb-5" />
            <div className="space-y-4">
              {[...Array(2)].map((_, i) => (
                <div key={i} className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <Skeleton className="w-8 h-8 rounded-lg bg-white/5 shrink-0" />
                  <Skeleton className="h-4 w-20 rounded-lg bg-white/5" />
                  <Skeleton className="h-10 flex-1 w-full rounded-xl bg-white/5" />
                </div>
              ))}
            </div>
          </div>
          {/* Tabs skeleton */}
          <div className="animate-fade-in-up delay-200">
            <Skeleton className="h-10 w-48 rounded-xl bg-white/5 mb-6" />
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/5 p-12 flex items-center justify-center">
              <Skeleton className="h-6 w-36 rounded-lg bg-white/5" />
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── Not found ─────────────────────────────────────

  if (!projectData) {
    return (
      <div className="min-h-screen flex items-center justify-center p-8">
        <div className="flex flex-col items-center text-center max-w-md">
          <div className="w-16 h-16 rounded-2xl bg-red-500/10 flex items-center justify-center mb-6">
            <AlertTriangle className="w-8 h-8 text-red-500" />
          </div>
          <h1 className="text-2xl font-bold text-white mb-2">Project Not Found</h1>
          <p className="text-[#9A9A9A] text-sm mb-8">
            This project doesn&apos;t exist or you don&apos;t have access to it.
          </p>
          <Button
            onClick={() => router.push("/dashboard/projects")}
            className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-6 h-10 transition-all"
          >
            <ArrowLeft size={16} className="mr-2" />
            Back to Projects
          </Button>
        </div>
      </div>
    )
  }

  const { project, sendKey } = projectData

  // ── Render ────────────────────────────────────────

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Back link */}
        <button
          onClick={() => router.push("/dashboard/projects")}
          className="inline-flex items-center gap-1.5 text-sm text-[#9A9A9A] hover:text-white transition-colors"
        >
          <ArrowLeft size={14} />
          Back to projects
        </button>

        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 animate-fade-in">
          <div>
            <h1 ref={projectHeading} tabIndex={-1} className="text-3xl font-bold tracking-tight text-white">
              {project.name}
            </h1>
            <p className="text-[#9A9A9A] mt-1 text-sm">Project settings and management</p>
          </div>
          <Button
            onClick={() => window.open("https://docs.sendify.100xbuild.com", "_blank")}
            variant="outline"
            className="border-white/10 text-[#9A9A9A] hover:text-white hover:bg-white/5 rounded-full h-10"
          >
            <BookOpen size={15} className="mr-2" />
            Documentation
          </Button>
        </div>

        {/* Credentials */}
        <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/5 animate-fade-in-up delay-100">
          <h2 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-5">Project Credentials</h2>
          <div className="space-y-4">
            <ProjectSendKey key={project._id} projectId={project._id} {...sendKey} />
            <CredentialField
              key={`project-id-${project._id}`}
              icon={<FileCode className="w-4 h-4 text-[#FFA500]" />}
              label="Project ID"
              value={project._id}
              description="Public project identifier."
            />
          </div>
        </div>

        {/* Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={selectTab}
          className="animate-fade-in-up delay-200"
        >
          <TabsList className="h-auto max-w-full flex-wrap justify-start bg-white/5 p-1 rounded-xl border border-white/5">
            <TabsTrigger
              value="setup"
              className="flex items-center gap-2 data-[state=active]:bg-gradient-to-r data-[state=active]:from-[#FF4D00]/20 data-[state=active]:to-[#FFC700]/20 data-[state=active]:text-white rounded-lg px-4 py-2 text-sm"
            >
              <Rocket size={15} />
              Setup
            </TabsTrigger>
            <TabsTrigger
              ref={membersTab}
              value="members"
              className="flex items-center gap-2 data-[state=active]:bg-gradient-to-r data-[state=active]:from-[#FF4D00]/20 data-[state=active]:to-[#FFC700]/20 data-[state=active]:text-white rounded-lg px-4 py-2 text-sm"
            >
              <Users size={15} />
              Members
            </TabsTrigger>
            <TabsTrigger
              value="general"
              className="flex items-center gap-2 data-[state=active]:bg-gradient-to-r data-[state=active]:from-[#FF4D00]/20 data-[state=active]:to-[#FFC700]/20 data-[state=active]:text-white rounded-lg px-4 py-2 text-sm"
            >
              <Settings size={15} />
              General
            </TabsTrigger>
            <TabsTrigger
              value="history"
              className="flex items-center gap-2 data-[state=active]:bg-gradient-to-r data-[state=active]:from-[#FF4D00]/20 data-[state=active]:to-[#FFC700]/20 data-[state=active]:text-white rounded-lg px-4 py-2 text-sm"
            >
              <Bell size={15} />
              History
            </TabsTrigger>
          </TabsList>

          <TabsContent value="setup">
            <ProjectSetup key={projectId} projectId={projectId} headingRef={focusTestHeading} />
          </TabsContent>

          {/* Members tab */}
          <TabsContent value="members">
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/[0.06] overflow-hidden">
              {members.length > 0 && (
                <div className="flex items-center justify-between px-5 pt-4 pb-2">
                  <p className="text-sm text-[#9A9A9A]">
                    {members.length} member{members.length !== 1 ? "s" : ""} loaded
                  </p>
                  <Button
                    size="sm"
                    type="button"
                    aria-haspopup="dialog"
                    disabled={bulkAudience === undefined}
                    aria-describedby={bulkAcceptance?.projectId === projectId ? "project-bulk-send-status" : undefined}
                    onClick={(event) => openComposer({ kind: "bulk" }, event.currentTarget)}
                    className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-4 h-8 text-xs transition-all"
                  >
                    <Rocket size={13} className="mr-1" />
                    Send to All
                  </Button>
                </div>
              )}
              <div id="project-bulk-send-status" role="status">
                {bulkAcceptance?.projectId === projectId && (
                  <p className="px-5 py-2 text-sm text-emerald-400">
                    Notification accepted and queued for {bulkAcceptance.count} {bulkAcceptance.count === 1 ? "member" : "members"}.
                    See History for this notification.
                  </p>
                )}
              </div>
              {membersStatus === "LoadingFirstPage" ? (
                <p role="status" className="px-5 py-8 text-sm text-[#9A9A9A]">Loading members…</p>
              ) : members.length > 0 ? (
                <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-b border-white/5 hover:bg-transparent">
                      <TableHead className="text-[#9A9A9A] font-medium w-10">#</TableHead>
                      <TableHead className="text-[#9A9A9A] font-medium">User ID</TableHead>
                      <TableHead className="text-[#9A9A9A] font-medium hidden sm:table-cell">Sendify ID</TableHead>
                      <TableHead className="text-[#9A9A9A] font-medium text-center">Send</TableHead>
                      <TableHead className="text-[#9A9A9A] font-medium text-center w-16">Remove</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {members.map((member, i) => (
                      <TableRow key={member._id} className="border-b border-white/5 hover:bg-white/[0.02]">
                        <TableCell className="font-mono text-[#9A9A9A]">{i + 1}</TableCell>
                        <TableCell className="font-mono text-sm text-white">{member.developerUserId}</TableCell>
                        <TableCell className="font-mono text-sm text-[#9A9A9A] hidden sm:table-cell">
                          {member._id}
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            size="sm"
                            type="button"
                            aria-haspopup="dialog"
                            aria-label={`Send notification to ${member.developerUserId}`}
                            onClick={(event) => openComposer({
                              kind: "individual",
                              memberId: member._id,
                              userId: member.developerUserId,
                            }, event.currentTarget)}
                            className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-3 h-8 text-xs transition-all"
                          >
                            <Rocket size={13} className="mr-1" />
                            Send
                          </Button>
                        </TableCell>
                        <TableCell className="text-center">
                          <button
                            type="button"
                            aria-label={`Remove member ${member.developerUserId}`}
                            onClick={(event) => {
                              removeMemberTrigger.current = event.currentTarget
                              setMemberToDelete({ id: member._id, userId: member.developerUserId })
                            }}
                            className="p-2 rounded-lg text-[#9A9A9A] hover:text-red-400 hover:bg-red-500/10 transition-all"
                          >
                            <Trash2 size={14} />
                          </button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
              ) : membersStatus === "Exhausted" ? (
                <div className="flex flex-col items-center py-16">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-4">
                    <Users className="w-6 h-6 text-[#FFA500]" />
                  </div>
                  <p className="text-white font-medium mb-1">No members yet</p>
                  <p className="text-sm text-[#9A9A9A] text-center max-w-sm">
                    Members are auto-created when you send a notification to a new user ID
                  </p>
                </div>
              ) : null}
              {(membersStatus === "CanLoadMore" || membersStatus === "LoadingMore") && (
                <div className="px-5 py-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={membersStatus === "LoadingMore"}
                    onClick={() => loadMoreMembers(50)}
                  >
                    {membersStatus === "LoadingMore" ? "Loading members…" : "Load more members"}
                  </Button>
                </div>
              )}
            </div>
          </TabsContent>

          {/* General tab */}
          <TabsContent value="general">
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/5 space-y-8">
              <div>
                <h3 className="text-sm font-medium text-white/50 uppercase tracking-widest mb-4">Project Settings</h3>
                <div className="space-y-3">
                  <label className="text-sm text-[#9A9A9A] block">Project Name</label>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <Input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-10 flex-1"
                    />
                    <Button
                      onClick={handleUpdateName}
                      disabled={isUpdating || !newName.trim()}
                      className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-5 h-10 disabled:opacity-50 transition-all"
                    >
                      {isUpdating ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save Changes"}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-white/5">
                <h3 className="text-sm font-medium text-red-400/80 uppercase tracking-widest mb-3">Danger Zone</h3>
                <div className="bg-red-500/5 border border-red-500/10 rounded-xl p-5">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                    <div>
                      <p className="font-medium text-white text-sm">Delete Project</p>
                      <p className="text-xs text-[#9A9A9A] mt-0.5">
                        Permanently deletes this project and invalidates its send credentials.
                      </p>
                    </div>
                    <Button
                      ref={deleteProjectTrigger}
                      onClick={() => setOpenDeleteDialog(true)}
                      className="bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-full px-4 h-9 text-sm border border-red-500/20"
                    >
                      <Trash2 size={14} className="mr-1.5" />
                      Delete project
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* History tab */}
          <TabsContent value="history">
            <NotificationHistory
              key={projectId}
              projectId={projectId}
              onSendTest={() => {
                focusTestOnArrival.current = true
                selectTab("setup")
              }}
            />
          </TabsContent>
        </Tabs>
      </div>

      <ProjectNotificationComposer
        key={projectId}
        projectId={projectId}
        projectName={project.name}
        target={composerTarget}
        memberIds={bulkAudience ?? []}
        onClose={() => setComposerTarget(null)}
        onBulkAccepted={(count) => setBulkAcceptance({ projectId, count })}
        restoreFocus={() => composerOpener.current?.focus()}
      />

      <DestructiveActionDialog
        open={!!memberToDelete}
        title={`Remove member ${memberToDelete?.userId ?? ""}?`}
        description={`This removes the member from ${project.name}’s roster. Sending to this user ID again will recreate the member.`}
        actionLabel="Remove member"
        pendingLabel="Removing member…"
        failureMessage="Could not remove the member. Try again or cancel."
        onConfirm={() => memberToDelete ? deleteMember({ id: memberToDelete.id }) : Promise.reject()}
        onClose={() => setMemberToDelete(null)}
        onSuccess={() => toast.success("Member removed", toastStyles.success)}
        restoreFocus={(confirmed) => {
          const trigger = removeMemberTrigger.current
          if (!confirmed && trigger?.isConnected) trigger.focus()
          else membersTab.current?.focus()
        }}
      />

      <DestructiveActionDialog
        open={openDeleteDialog}
        title={`Delete project ${project.name}?`}
        description="This permanently deletes the project, its members, notification history, and queued notifications. Its send credentials will stop working."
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
    </div>
  )
}
