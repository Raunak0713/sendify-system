"use client"

import { useRef, useState, type FormEvent } from "react"
import { useMutation } from "convex/react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { toastStyles } from "../lib/toast"
import { createProjectSchema } from "../lib/validations"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog"
import { FieldError, FieldLabel } from "./ui/field"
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
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Create a project</DialogTitle>
          <DialogDescription>Name it after the app that will send notifications.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleCreate}>
          <div>
            <FieldLabel htmlFor="project-name">Project name</FieldLabel>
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
            />
            {nameError && <FieldError id="project-name-error" role="alert">{nameError}</FieldError>}
            {createError && <FieldError id="project-create-error" role="alert">{createError}</FieldError>}
          </div>

          <DialogFooter className="mt-6">
            <Button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={isCreating}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isCreating}
            >
              {isCreating && <Loader2 aria-hidden="true" className="animate-spin" />}
              {isCreating ? "Creating project…" : "Create project"}
            </Button>
          </DialogFooter>
          <p role="status" className="sr-only">{isCreating ? "Creating project…" : ""}</p>
        </form>
      </DialogContent>
    </Dialog>
  )
}
