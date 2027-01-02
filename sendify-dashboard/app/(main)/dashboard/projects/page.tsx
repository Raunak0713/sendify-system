"use client"

import { useRef, useState, type FormEvent, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useMutation } from "convex/react"
import { api } from "../../../../convex/_generated/api"
import type { FunctionReturnType } from "convex/server"
import { Button } from "../../../../components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "../../../../components/ui/dialog"
import { Input } from "../../../../components/ui/input"
import { Plus, Folder, Sparkles, Loader2, ArrowRight } from "lucide-react"
import { Skeleton } from "../../../../components/ui/skeleton"
import { toast } from "sonner"
import { toastStyles } from "../../../../lib/toast"
import { createProjectSchema } from "../../../../lib/validations"

export default function ProjectsPage() {
  const router = useRouter()
  const projects = useQuery(api.project.getAllProjects, {})
  const deletions = useQuery(api.projectDeletion.getRecent, {}) ?? []
  const createProject = useMutation(api.project.createProject)

  const [open, setOpen] = useState(false)
  const [projectName, setProjectName] = useState("")
  const [isCreating, setIsCreating] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const dialogOpener = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const createInProgress = useRef(false)

  const openCreateDialog = (event: MouseEvent<HTMLButtonElement>) => {
    dialogOpener.current = event.currentTarget
    setOpen(true)
  }

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (createInProgress.current) return

    setCreateError(null)
    const result = createProjectSchema.safeParse({ name: projectName })
    if (!result.success) {
      setNameError(result.error.issues[0]?.message ?? "Enter a valid project name")
      nameInput.current?.focus()
      return
    }
    createInProgress.current = true
    setIsCreating(true)
    try {
      const { projectId } = await createProject({ name: result.data.name })
      setProjectName("")
      setOpen(false)
      toast.success("Project created successfully", toastStyles.success)
      router.push(`/dashboard/projects/${projectId}?tab=setup`)
    } catch {
      setCreateError("Could not create the project. Try again.")
      nameInput.current?.focus()
    } finally {
      createInProgress.current = false
      setIsCreating(false)
    }
  }

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-10 animate-fade-in">
          <div>
            <h1 id="project-list-heading" tabIndex={-1} className="text-3xl font-bold tracking-tight text-white">
              Your Projects
            </h1>
            <p className="text-[#9A9A9A] mt-1">Manage and organize your projects</p>
          </div>
          <Button
            onClick={openCreateDialog}
            className="bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold rounded-full px-5 py-2.5 shadow-lg hover:shadow-[#FF4D00]/25 hover:scale-[1.02] active:scale-[0.98] transition-all h-auto"
          >
            <Plus size={18} className="mr-1.5" />
            New Project
          </Button>
        </div>

        {deletions.length > 0 && (
          <section aria-labelledby="project-deletions-heading" className="mb-6 rounded-xl border border-white/10 p-4">
            <h2 id="project-deletions-heading" className="mb-2 text-sm font-semibold">Project deletions</h2>
            <ul className="space-y-2">
              {deletions.map((deletion) => <ProjectDeletionStatus key={deletion._id} deletion={deletion} />)}
            </ul>
          </section>
        )}

        {/* Content */}
        {projects === undefined ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-44 rounded-2xl bg-white/5" />
            ))}
          </div>
        ) : projects.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 animate-fade-in-up delay-200">
            {projects.map((project) => (
              <Link
                key={project._id}
                href={`/dashboard/projects/${project._id}`}
                className="group relative bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/[0.06] hover:border-[#FF4D00]/20 focus-visible:border-[#FF4D00]/20 transition-all hover:-translate-y-1 focus-visible:-translate-y-1"
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF4D00]/15 to-[#FFC700]/15 flex items-center justify-center">
                    <Folder className="w-5 h-5 text-[#FFA500]" />
                  </div>
                  <span className="text-xs font-medium text-[#9A9A9A] px-2.5 py-1 rounded-full bg-white/5">
                    Project
                  </span>
                </div>
                <h2 className="text-lg font-semibold text-white mb-1 wrap-anywhere">
                  {project.name}
                </h2>
                <p className="pr-8 text-sm text-[#9A9A9A]">{project._id.slice(0, 12)}...</p>
                <ArrowRight
                  aria-hidden="true"
                  className="absolute bottom-6 right-5 w-4 h-4 text-[#9A9A9A] group-hover:text-[#FFC700] group-hover:translate-x-0.5 group-focus-visible:text-[#FFC700] group-focus-visible:translate-x-0.5 transition-all"
                />
              </Link>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-24 animate-fade-in-up delay-200">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-6">
              <Folder className="w-8 h-8 text-[#FFA500]" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">No projects yet</h2>
            <p className="text-[#9A9A9A] text-sm mb-8 text-center max-w-sm">
              Create your first project to start sending notifications
            </p>
            <Button
              onClick={openCreateDialog}
              className="bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold rounded-full px-6 py-2.5 shadow-lg hover:shadow-[#FF4D00]/25 hover:scale-[1.02] active:scale-[0.98] transition-all h-auto"
            >
              <Plus size={18} className="mr-1.5" />
              Create Your First Project
            </Button>
          </div>
        )}
      </div>

      {/* Create dialog */}
      <Dialog open={open} onOpenChange={(nextOpen) => {
        if (!createInProgress.current) setOpen(nextOpen)
      }}>
        <DialogContent
          className="bg-[#1A1A1D] border border-white/10 rounded-2xl shadow-2xl max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dialogOpener.current?.focus()
          }}
        >
          <DialogHeader>
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF4D00]/15 to-[#FFC700]/15 flex items-center justify-center">
                <Folder className="w-5 h-5 text-[#FFA500]" />
              </div>
              <DialogTitle className="text-xl font-bold text-white">Create a New Project</DialogTitle>
            </div>
            <DialogDescription className="text-sm text-[#9A9A9A]">Give your project a name to get started</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate}>
            <div className="space-y-2">
              <label htmlFor="project-name" className="text-sm font-medium text-white/70 block">Project Name</label>
              <Input
                ref={nameInput}
                id="project-name"
                name="projectName"
                value={projectName}
                readOnly={isCreating}
                onChange={(event) => {
                  const name = event.target.value
                  setProjectName(name)
                  setCreateError(null)
                  if (nameError) {
                    const result = createProjectSchema.safeParse({ name })
                    setNameError(result.success ? null : (result.error.issues[0]?.message ?? "Enter a valid project name"))
                  }
                }}
                aria-required="true"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? "project-name-error" : createError ? "project-create-error" : undefined}
                placeholder="My awesome app"
                className="bg-[#0F0F11] border-white/10 text-white rounded-xl h-11 focus:ring-[#FF4D00]/50 focus:border-[#FF4D00]/50"
              />
              {nameError && <p id="project-name-error" role="alert" className="text-sm text-red-300">{nameError}</p>}
              {createError && <p id="project-create-error" role="alert" className="text-sm text-red-300">{createError}</p>}
            </div>

            <DialogFooter className="gap-2 mt-4">
              <Button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isCreating}
                variant="ghost"
                className="text-[#9A9A9A] hover:text-white rounded-full h-10"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isCreating}
                className="bg-gradient-to-r from-[#FF4D00] to-[#FFC700] text-black font-semibold rounded-full px-6 h-10 hover:shadow-[#FF4D00]/25 disabled:opacity-50"
              >
                {isCreating && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                {isCreating ? "Creating project…" : "Create Project"}
              </Button>
            </DialogFooter>
            <p role="status" className="sr-only">{isCreating ? "Creating project…" : ""}</p>
          </form>
        </DialogContent>
      </Dialog>
    </div>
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

  return (
    <li className="space-y-1 text-sm">
      <p role="status">
        {deletion.completedAt !== undefined
          ? "Project deletion completed."
          : deletion.lastError
            ? `Deletion of ${deletion.projectName} will retry automatically.`
            : `Deleting ${deletion.projectName}…`}
        {" "}{deletion.recordsRemoved} records removed.
      </p>
      {deletion.lastError && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => void requestRetry()}>
          {pending ? "Requesting retry…" : "Retry now"}
        </Button>
      )}
      {deletion.lastError && retryError && <p role="alert">Could not request a retry. Try again.</p>}
    </li>
  )
}
