"use client"

import { useRef, useState } from "react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { Trash2, Users } from "lucide-react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { toast } from "sonner"
import { api } from "../../../../../../convex/_generated/api"
import type { Id } from "../../../../../../convex/_generated/dataModel"
import { DestructiveActionDialog } from "../../../../../../components/DestructiveActionDialog"
import { EmptyState } from "../../../../../../components/EmptyState"
import { PageBody, PageHeader } from "../../../../../../components/PageHeader"
import { ProjectBreadcrumb } from "../../../../../../components/ProjectBreadcrumb"
import { ProjectNotFound } from "../../../../../../components/ProjectNotFound"
import { ProjectNotificationComposer, type ComposerTarget } from "../../../../../../components/ProjectNotificationComposer"
import { Badge } from "../../../../../../components/ui/badge"
import { Button } from "../../../../../../components/ui/button"
import { Card, CardTitle } from "../../../../../../components/ui/card"
import { Skeleton } from "../../../../../../components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../../../../components/ui/table"
import { useProjectStats } from "../../../../../../hooks/use-project-stats"
import { toastStyles } from "../../../../../../lib/toast"
import { cn } from "../../../../../../lib/utils"

const PAGE_SIZE = 50

export default function RecipientsPage() {
  const projectId = useParams().projectId as Id<"projects">
  const projectData = useQuery(api.project.getProjectById, { projectId })

  if (projectData === undefined) {
    return (
      <PageBody>
        <p role="status" className="sr-only">Loading recipients…</p>
        <Skeleton className="h-10 w-80 max-w-full" />
        <Skeleton className="h-16 w-96 max-w-full" />
        <div className="grid gap-7 xl:grid-cols-[5fr_3fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-96 max-xl:hidden" />
        </div>
      </PageBody>
    )
  }
  if (!projectData) return <ProjectNotFound />

  return <Recipients key={projectId} projectId={projectId} projectName={projectData.project.name} />
}

function Recipients({ projectId, projectName }: { projectId: Id<"projects">; projectName: string }) {
  const { results: members, status, loadMore } = usePaginatedQuery(
    api.project.getProjectMembers, { projectId }, { initialNumItems: PAGE_SIZE },
  )
  const audience = useQuery(api.project.getProjectBulkAudience, { projectId })
  const { recipients: total } = useProjectStats(projectId)
  const deleteMember = useMutation(api.member.deleteMember)

  const heading = useRef<HTMLHeadingElement>(null)
  const [target, setTarget] = useState<ComposerTarget | null>(null)
  const [isSending, setIsSending] = useState(false)
  const composerOpener = useRef<HTMLButtonElement>(null)
  const [bulkAccepted, setBulkAccepted] = useState<number | null>(null)
  const [memberToDelete, setMemberToDelete] = useState<{ id: Id<"members">; userId: string } | null>(null)
  const removeTrigger = useRef<HTMLButtonElement>(null)

  const openComposer = (next: ComposerTarget, opener: HTMLButtonElement) => {
    composerOpener.current = opener
    setTarget(next)
  }
  const selectedId = target?.kind === "individual" ? target.memberId : undefined
  const hasMembers = members.length > 0

  return (
    <PageBody>
      <ProjectBreadcrumb projectId={projectId} projectName={projectName} section="Recipients" />

      <PageHeader
        title="Recipients"
        headingRef={heading}
        ruled={false}
        badge={total !== undefined && <Badge outlined tone="peach" className="px-4 text-xl">{total}<span className="sr-only"> in total</span></Badge>}
        action={hasMembers && (
          <Button
            type="button"
            size="lg"
            variant="raised"
            disabled={audience === undefined || isSending}
            onClick={(event) => openComposer({ kind: "bulk" }, event.currentTarget)}
          >
            Send to all
          </Button>
        )}
      />

      <div role="status" className="empty:hidden">
        {bulkAccepted !== null && (
          <p className="rounded-box border-2 bg-mint px-5 py-4 text-lg font-medium">
            Notification accepted and queued for {bulkAccepted} {bulkAccepted === 1 ? "recipient" : "recipients"}.{" "}
            <Link href={`/dashboard/projects/${projectId}?tab=activity`} className="font-semibold underline underline-offset-4">See Activity</Link>
          </p>
        )}
      </div>

      <div className={cn("grid items-start gap-7", (hasMembers || target) && "xl:grid-cols-[5fr_3fr]")}>
        <div className="min-w-0">
          <Card className="overflow-hidden">
            {status === "LoadingFirstPage" ? (
              <p role="status" className="px-6 py-10 text-lg">Loading recipients…</p>
            ) : hasMembers ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User ID</TableHead>
                    <TableHead className="hidden md:table-cell">Sendify ID</TableHead>
                    <TableHead><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((member) => (
                    <TableRow key={member._id} className={cn(member._id === selectedId && "bg-mint")}>
                      <TableCell className="text-lg font-semibold break-all">{member.developerUserId}</TableCell>
                      <TableCell className="hidden font-mono break-all text-soft md:table-cell">{member._id}</TableCell>
                      <TableCell className="w-px">
                        <div className="flex justify-end gap-2.5">
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            disabled={isSending}
                            aria-label={`Send notification to ${member.developerUserId}`}
                            onClick={(event) => openComposer({
                              kind: "individual", memberId: member._id, userId: member.developerUserId,
                            }, event.currentTarget)}
                          >
                            Send
                          </Button>
                          <Button
                            size="icon"
                            variant="outline"
                            type="button"
                            aria-label={`Remove recipient ${member.developerUserId}`}
                            onClick={(event) => {
                              removeTrigger.current = event.currentTarget
                              setMemberToDelete({ id: member._id, userId: member.developerUserId })
                            }}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : status === "Exhausted" ? (
              <EmptyState
                icon={Users}
                title="No recipients yet"
                description="Sendify adds a recipient when you first send to their user ID."
                action={<Button asChild><Link href="/dashboard/playground">Send a test</Link></Button>}
              />
            ) : null}
          </Card>

          {(hasMembers || status === "CanLoadMore" || status === "LoadingMore") && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
              <p className="text-lg text-soft">{members.length}{total !== undefined && ` of ${total}`} loaded</p>
              {(status === "CanLoadMore" || status === "LoadingMore") && (
                <Button type="button" variant="outline" className="h-12" disabled={status === "LoadingMore"} onClick={() => loadMore(PAGE_SIZE)}>
                  {status === "LoadingMore" ? "Loading recipients…" : "Load more"}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* On small screens the form comes first, because focus moves to it when it opens. */}
        <ProjectNotificationComposer
          projectId={projectId}
          target={target}
          memberIds={audience ?? []}
          isSending={isSending}
          onSendingChange={setIsSending}
          onClose={() => setTarget(null)}
          onBulkAccepted={setBulkAccepted}
          restoreFocus={() => composerOpener.current?.focus()}
        />
        {!target && hasMembers && (
          <Card tone="sky" raised className="p-6 max-xl:hidden sm:p-7">
            <CardTitle>Send</CardTitle>
            <p className="mt-3 text-lg font-medium">Choose Send beside a recipient, or send to all of them.</p>
          </Card>
        )}
      </div>

      <DestructiveActionDialog
        open={!!memberToDelete}
        title={`Remove recipient ${memberToDelete?.userId ?? ""}?`}
        description={`This removes the recipient from ${projectName}. Sending to this user ID again will add them back.`}
        actionLabel="Remove recipient"
        pendingLabel="Removing recipient…"
        failureMessage="Could not remove the recipient. Try again or cancel."
        onConfirm={() => memberToDelete ? deleteMember({ id: memberToDelete.id }) : Promise.reject()}
        onClose={() => setMemberToDelete(null)}
        onSuccess={() => {
          if (memberToDelete?.id === selectedId) setTarget(null)
          toast.success("Recipient removed", toastStyles.success)
        }}
        restoreFocus={(confirmed) => {
          const trigger = removeTrigger.current
          if (!confirmed && trigger?.isConnected) trigger.focus()
          else heading.current?.focus()
        }}
      />
    </PageBody>
  )
}
