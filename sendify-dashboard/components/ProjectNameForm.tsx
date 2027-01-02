"use client"

import { useRef, useState, type FormEvent } from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import { toastStyles } from "../lib/toast"
import { updateProjectNameSchema } from "../lib/validations"
import { Button } from "./ui/button"
import { FieldLabel } from "./ui/field"
import { Input } from "./ui/input"

/** Unsaved text, and the saved name that the operator was looking at when they started typing. */
export type ProjectNameDraft = { projectId: string; value: string; base: string }

export function ProjectNameForm({ projectId, savedName, draft, onDraftChange }: {
  projectId: Id<"projects">
  savedName: string
  draft: ProjectNameDraft | null
  onDraftChange: (draft: ProjectNameDraft | null) => void
}) {
  const changeName = useMutation(api.project.changeProjectName)
  const [isSaving, setIsSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // Without a draft, the field follows the saved name.
  const name = draft?.value ?? savedName
  const conflict = draft !== null && draft.base !== savedName && draft.value.trim() !== savedName

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSaving) return
    const result = updateProjectNameSchema.safeParse({ name })
    if (!result.success) {
      toast.error(result.error.issues[0]?.message ?? "Invalid input", toastStyles.error)
      return
    }
    setIsSaving(true)
    try {
      // The server refuses the change if the name on screen is no longer the saved one.
      await changeName({ id: projectId, name: result.data.name, expectedName: savedName })
      onDraftChange(null)
      toast.success("Project name updated", toastStyles.success)
    } catch (error) {
      const changed = error instanceof ConvexError && error.data === "NAME_CHANGED"
      toast.error(
        changed ? "The name changed in another session. Review it, then save again." : "Failed to update project name",
        toastStyles.error,
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form onSubmit={save}>
      <FieldLabel htmlFor="project-settings-name">Project name</FieldLabel>
      <Input
        ref={input}
        id="project-settings-name"
        value={name}
        readOnly={isSaving}
        aria-describedby={conflict ? "project-name-conflict" : undefined}
        onChange={({ target: { value } }) => {
          const base = draft?.base ?? savedName
          onDraftChange(value === savedName ? null : { projectId, value, base })
        }}
      />
      <div role="status">
        {conflict && (
          <p id="project-name-conflict" className="mt-3 rounded-control border-2 bg-peach px-4 py-3 font-medium wrap-anywhere">
            This project was renamed to “{savedName}” while you were typing. Your text isn&apos;t saved.
          </p>
        )}
      </div>
      <div className="mt-5 flex flex-wrap gap-4">
        <Button type="submit" disabled={isSaving || !name.trim()} className="h-12 text-lg">
          {isSaving
            ? <><Loader2 aria-hidden="true" className="animate-spin" />Saving…</>
            : conflict ? "Overwrite with my name" : "Save changes"}
        </Button>
        {conflict && (
          <Button
            type="button"
            variant="outline"
            disabled={isSaving}
            onClick={() => {
              onDraftChange(null)
              input.current?.focus()
            }}
            className="h-12 text-lg"
          >
            Use the saved name
          </Button>
        )}
      </div>
    </form>
  )
}
