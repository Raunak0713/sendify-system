"use client"

import { Suspense, useState, useEffect, useRef } from "react"
import { useQuery, useMutation } from "convex/react"
import { api } from "../../../../../convex/_generated/api"
import { Button } from "../../../../../components/ui/button"
import { Input } from "../../../../../components/ui/input"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../../../../components/ui/tabs"
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "../../../../../components/ui/table"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "../../../../../components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "../../../../../components/ui/popover"
import {
  Eye,
  Trash2,
  Copy,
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
import { sendNotificationSchema, updateProjectNameSchema } from "../../../../../lib/validations"
import { ProjectSendKey } from "../../../../../components/ProjectSendKey"
import { ProjectSetup } from "../../../../../components/ProjectSetup"
import { NotificationHistory } from "../../../../../components/NotificationHistory"
import { notificationApi } from "../../../../../services/notification-service"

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

  const [projectIdVisible, setProjectIdVisible] = useState(false)
  const projectName = projectData?.project?.name ?? ""
  const [newName, setNewName] = useState(projectName)
  const [openDeleteDialog, setOpenDeleteDialog] = useState(false)
  const [memberToDelete, setMemberToDelete] = useState<Id<"members"> | null>(null)
  const [openPopover, setOpenPopover] = useState<string | null>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const sendInProgress = useRef(false)
  const sendIntents = useRef(new Map<string, { payload: string; key: string }>())
  // Per-member popover state so forms don't share dirty data
  const [notificationDataMap, setNotificationDataMap] = useState<
    Record<string, { content: string; buttonText: string; buttonUrl: string }>
  >({})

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

  const handleDeleteProject = async () => {
    setIsDeleting(true)
    try {
      await deleteProject({ id: projectId })
      toast.success("Project deleted", toastStyles.success)
      router.push("/dashboard/projects")
    } catch {
      toast.error("Failed to delete project", toastStyles.error)
      setIsDeleting(false)
      setOpenDeleteDialog(false)
    }
  }

  const handleDeleteMember = async (memberId: Id<"members">) => {
    try {
      await deleteMember({ id: memberId })
      toast.success("Member removed", toastStyles.success)
      setMemberToDelete(null)
    } catch {
      toast.error("Failed to remove member", toastStyles.error)
    }
  }

  const getNotificationData = (memberId: string) =>
    notificationDataMap[memberId] ?? { content: "", buttonText: "", buttonUrl: "" }

  const setNotificationDataFor = (
    memberId: string,
    data: { content: string; buttonText: string; buttonUrl: string },
  ) => {
    setNotificationDataMap((prev) => ({ ...prev, [memberId]: data }))
  }

  const handleSend = async (userIds: string[], draftId: string) => {
    if (sendInProgress.current) return

    const raw = getNotificationData(draftId)
    const result = sendNotificationSchema.safeParse(raw)
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "Invalid input", toastStyles.error)
      return
    }
    const { content, buttonText, buttonUrl } = result.data
    const payload = {
      userIds: [...userIds].sort(),
      projectId,
      content,
      buttonText: buttonText || undefined,
      buttonUrl: buttonUrl || undefined,
    }
    const payloadKey = JSON.stringify(payload)
    let intent = sendIntents.current.get(draftId)
    if (intent?.payload !== payloadKey) {
      intent = { payload: payloadKey, key: crypto.randomUUID() }
      sendIntents.current.set(draftId, intent)
    }

    sendInProgress.current = true
    setIsSending(true)
    try {
      await notificationApi.send(payload, intent.key)
      sendIntents.current.delete(draftId)
      toast.success("Notification queued for delivery", toastStyles.success)
      setOpenPopover(null)
      setNotificationDataMap((prev) => {
        const next = { ...prev }
        delete next[draftId]
        return next
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send notification", toastStyles.error)
    } finally {
      sendInProgress.current = false
      setIsSending(false)
    }
  }

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    toast.success(`${label} copied`, toastStyles.success)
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

  const { project, members, sendKey } = projectData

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
            <h1 className="text-3xl font-bold tracking-tight text-white">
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
              icon={<FileCode className="w-4 h-4 text-[#FFA500]" />}
              label="PROJECT ID"
              value={project._id}
              visible={projectIdVisible}
              onToggle={() => setProjectIdVisible(!projectIdVisible)}
              onCopy={() => copyToClipboard(project._id, "Project ID")}
            />
          </div>
        </div>

        {/* Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(nextTab) => {
            const nextParams = new URLSearchParams(searchParams.toString())
            nextParams.set("tab", nextTab)
            router.replace(`/dashboard/projects/${projectId}?${nextParams}`, { scroll: false })
          }}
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
            <ProjectSetup key={projectId} projectId={projectId} />
          </TabsContent>

          {/* Members tab */}
          <TabsContent value="members">
            <div className="bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl border border-white/[0.06] overflow-hidden">
              {members && members.length > 0 && (
                <div className="flex items-center justify-between px-5 pt-4 pb-2">
                  <p className="text-sm text-[#9A9A9A]">
                    {members.length} member{members.length !== 1 ? "s" : ""}
                  </p>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        size="sm"
                        className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-4 h-8 text-xs transition-all"
                      >
                        <Rocket size={13} className="mr-1" />
                        Send to All
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="bg-[#1A1A1D] border border-white/10 rounded-xl shadow-xl p-4 w-[90vw] max-w-80 z-50">
                      <h3 className="font-semibold text-white text-sm mb-4">
                        Send to All ({members.length} members)
                      </h3>
                      <div className="space-y-3">
                        <div>
                          <label className="text-xs text-[#9A9A9A] block mb-1">Content</label>
                          <Input
                            value={notificationDataMap["__bulk"]?.content ?? ""}
                            disabled={isSending}
                            onChange={(e) =>
                              setNotificationDataMap((prev) => ({
                                ...prev,
                                __bulk: { ...prev.__bulk, content: e.target.value.slice(0, 280), buttonText: prev.__bulk?.buttonText ?? "", buttonUrl: prev.__bulk?.buttonUrl ?? "" },
                              }))
                            }
                            placeholder="Type your message..."
                            className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-9 text-sm"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-[#9A9A9A] block mb-1">Button text (optional)</label>
                          <Input
                            value={notificationDataMap["__bulk"]?.buttonText ?? ""}
                            disabled={isSending}
                            onChange={(e) =>
                              setNotificationDataMap((prev) => ({
                                ...prev,
                                __bulk: { ...prev.__bulk, buttonText: e.target.value, content: prev.__bulk?.content ?? "", buttonUrl: prev.__bulk?.buttonUrl ?? "" },
                              }))
                            }
                            placeholder="View details"
                            className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-9 text-sm"
                          />
                        </div>
                        <div className="flex justify-end pt-1">
                          <Button
                            disabled={isSending}
                            onClick={() => handleSend(members.map((member) => member.developerUserId), "__bulk")}
                            className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-4 h-9 text-sm transition-all"
                          >
                            {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send to All"}
                          </Button>
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              )}
              {members && members.length > 0 ? (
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
                          <Popover
                            open={openPopover === member._id}
                            onOpenChange={(open) => setOpenPopover(open ? member._id : null)}
                          >
                            <PopoverTrigger asChild>
                              <Button
                                size="sm"
                                className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-3 h-8 text-xs transition-all"
                              >
                                <Rocket size={13} className="mr-1" />
                                Send
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent className="bg-[#1A1A1D] border border-white/10 rounded-xl shadow-xl p-4 w-[90vw] max-w-80 z-50">
                              <h3 className="font-semibold text-white text-sm mb-4">Send Notification</h3>
                              <div className="space-y-3">
                                <div>
                                  <label className="text-xs text-[#9A9A9A] block mb-1">
                                    Content
                                    <span className="ml-2 text-[#9A9A9A]/60">
                                      {getNotificationData(member._id).content.length}/280
                                    </span>
                                  </label>
                                  <Input
                                    value={getNotificationData(member._id).content}
                                    disabled={isSending}
                                    onChange={(e) => {
                                      const val = e.target.value.slice(0, 280)
                                      setNotificationDataFor(member._id, {
                                        ...getNotificationData(member._id),
                                        content: val,
                                      })
                                    }}
                                    placeholder="Type your message..."
                                    maxLength={280}
                                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-9 text-sm"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-[#9A9A9A] block mb-1">Button text (optional)</label>
                                  <Input
                                    value={getNotificationData(member._id).buttonText}
                                    disabled={isSending}
                                    onChange={(e) =>
                                      setNotificationDataFor(member._id, {
                                        ...getNotificationData(member._id),
                                        buttonText: e.target.value,
                                      })
                                    }
                                    placeholder="View details"
                                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-9 text-sm"
                                  />
                                </div>
                                <div>
                                  <label className="text-xs text-[#9A9A9A] block mb-1">Button URL (optional)</label>
                                  <Input
                                    value={getNotificationData(member._id).buttonUrl}
                                    disabled={isSending}
                                    onChange={(e) =>
                                      setNotificationDataFor(member._id, {
                                        ...getNotificationData(member._id),
                                        buttonUrl: e.target.value,
                                      })
                                    }
                                    placeholder="https://example.com"
                                    className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-9 text-sm"
                                  />
                                </div>
                                <div className="flex justify-end pt-1">
                                  <Button
                                    disabled={isSending}
                                    onClick={() => handleSend([member.developerUserId], member._id)}
                                    className="bg-white/[0.08] hover:bg-white/[0.12] text-white/80 hover:text-white rounded-full px-4 h-9 text-sm transition-all"
                                  >
                                    {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send Notification"}
                                  </Button>
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                        </TableCell>
                        <TableCell className="text-center">
                          <button
                            onClick={() => setMemberToDelete(member._id)}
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
              ) : (
                <div className="flex flex-col items-center py-16">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-4">
                    <Users className="w-6 h-6 text-[#FFA500]" />
                  </div>
                  <p className="text-white font-medium mb-1">No members yet</p>
                  <p className="text-sm text-[#9A9A9A] text-center max-w-sm">
                    Members are auto-created when you send a notification to a new user ID
                  </p>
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
                        This action cannot be undone. All data will be permanently removed.
                      </p>
                    </div>
                    <Button
                      onClick={() => setOpenDeleteDialog(true)}
                      className="bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-full px-4 h-9 text-sm border border-red-500/20"
                    >
                      <Trash2 size={14} className="mr-1.5" />
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* History tab */}
          <TabsContent value="history">
            <NotificationHistory projectId={projectId} />
          </TabsContent>
        </Tabs>
      </div>

      {/* Member delete confirmation */}
      <Dialog open={!!memberToDelete} onOpenChange={(open) => !open && setMemberToDelete(null)}>
        <DialogContent className="bg-[#1A1A1D] border border-white/10 rounded-2xl shadow-2xl max-w-sm">
          <div className="flex flex-col items-center text-center p-2">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center mb-4">
              <AlertTriangle className="w-7 h-7 text-red-500" />
            </div>
            <DialogHeader>
              <DialogTitle className="text-xl font-bold text-white">Remove Member</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-[#9A9A9A] mt-2 mb-6 max-w-sm">
              Are you sure? The member will no longer receive notifications from this project.
            </p>
            <DialogFooter className="flex gap-3 w-full">
              <Button
                onClick={() => setMemberToDelete(null)}
                variant="ghost"
                className="flex-1 text-[#9A9A9A] hover:text-white rounded-full h-10"
              >
                Cancel
              </Button>
              <Button
                onClick={() => memberToDelete && handleDeleteMember(memberToDelete)}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white rounded-full h-10"
              >
                Remove
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Project delete confirmation */}
      <Dialog open={openDeleteDialog} onOpenChange={setOpenDeleteDialog}>
        <DialogContent className="bg-[#1A1A1D] border border-white/10 rounded-2xl shadow-2xl max-w-md">
          <div className="flex flex-col items-center text-center p-2">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center mb-4">
              <AlertTriangle className="w-7 h-7 text-red-500" />
            </div>
            <DialogHeader>
              <DialogTitle className="text-xl font-bold text-white">Delete Project</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-[#9A9A9A] mt-2 mb-6 max-w-sm">
              Are you sure? This will permanently delete the project, all members, notifications, and associated data.
            </p>
            <DialogFooter className="flex gap-3 w-full">
              <Button
                onClick={() => setOpenDeleteDialog(false)}
                variant="ghost"
                className="flex-1 text-[#9A9A9A] hover:text-white rounded-full h-10"
              >
                Cancel
              </Button>
              <Button
                onClick={handleDeleteProject}
                disabled={isDeleting}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white rounded-full h-10"
              >
                {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm Delete"}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ── Credential field sub-component ─────────────────

function CredentialField({
  icon,
  label,
  value,
  visible,
  onToggle,
  onCopy,
}: {
  icon: React.ReactNode
  label: string
  value: string
  visible: boolean
  onToggle: () => void
  onCopy: () => void
}) {
  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
      <div className="flex items-center gap-2 min-w-[110px]">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center">
          {icon}
        </div>
        <span className="text-sm font-medium text-white/70">{label}</span>
      </div>
      <div className="relative flex-1 w-full">
        <div className="bg-[#0F0F11] border border-white/5 rounded-xl px-4 py-2.5 text-sm font-mono text-white/80 flex items-center justify-between">
          <span className="truncate">{visible ? value : "•".repeat(Math.min(value.length, 30))}</span>
          <div className="flex items-center gap-1.5 shrink-0 ml-3">
            <button
              onClick={onToggle}
              className="p-1.5 rounded-lg hover:bg-white/5 text-[#9A9A9A] hover:text-white transition-all"
            >
              <Eye size={15} />
            </button>
            <button
              onClick={onCopy}
              className="p-1.5 rounded-lg hover:bg-white/5 text-[#9A9A9A] hover:text-white transition-all"
            >
              <Copy size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
