"use client"

import { useRef, useState, type FormEvent } from "react"
import { useMutation } from "convex/react"
import { Folder, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { toastStyles } from "../lib/toast"
import { createProjectSchema } from "../lib/validations"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog"
import { Input } from "./ui/input"

export function CreateProjectDialog({ open, onOpenChange, onCreated, restoreFocus }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (projectId: Id<"projects">) => void
  restoreFocus: () => void
}) {
  const createProject = useMutation(api.project.createProject)
  const [projectName, setProjectName] = useState("")
  const [isCreating, setIsCreating] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const createInProgress = useRef(false)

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
      onOpenChange(false)
      toast.success("Project created successfully", toastStyles.success)
      onCreated(projectId)
    } catch {
      setCreateError("Could not create the project. Try again.")
      nameInput.current?.focus()
    } finally {
      createInProgress.current = false
      setIsCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!createInProgress.current) onOpenChange(nextOpen)
    }}>
      <DialogContent
        className="bg-[#1A1A1D] border border-white/10 rounded-2xl shadow-2xl max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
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
              onClick={() => onOpenChange(false)}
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
  )
}
