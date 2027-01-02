import Link from "next/link"
import { ArrowLeft, FolderX } from "lucide-react"
import { MessagePage } from "./MessagePage"
import { Button } from "./ui/button"

export function ProjectNotFound() {
  return (
    <MessagePage
      title="Project not found"
      description="This project doesn’t exist, or you don’t have access to it."
      icon={<FolderX />}
      action={(
        <Button asChild variant="raised" size="lg">
          <Link href="/dashboard/projects"><ArrowLeft aria-hidden="true" />Back to projects</Link>
        </Button>
      )}
    />
  )
}
