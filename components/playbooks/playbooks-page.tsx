"use client"

import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocListRow } from "@/components/docs/doc-list-row"
import { useLibrary } from "@/components/docs/library-provider"
import { EmptyState } from "@/components/empty-state"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { NewPlaybookTaskButton } from "@/components/playbooks/new-task-button"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"
import { docHref, docLabel } from "@/lib/docs/places"

/** Playbooks under Company: what each is for, and a task from any of them. */
export function PlaybooksPage({ docId }: { docId: Id<"docs"> }) {
  const library = useLibrary()
  const playbooks = useQuery(api.playbooks.list, {})?.playbooks
  const add = () => void library.createPage({ kind: "company" }, docId)
  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pt-6 pb-20 md:px-6 md:pt-12">
      <h1 className="px-2 text-2xl font-semibold tracking-tight">Playbooks</h1>
      <div className="mt-1.5 mb-5 flex flex-wrap items-center gap-1 px-2 text-ui text-muted-foreground">
        <span className="mr-1">How we do the jobs that repeat.</span>
        <Button variant="quiet" size="sm" onClick={add}>
          <PlusNavIcon />
          New playbook
        </Button>
      </div>
      {playbooks === undefined ? (
        <div className="flex flex-col gap-2 px-2" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : playbooks.length === 0 ? (
        <EmptyState
          className="py-10"
          art="playbook"
          title="No playbooks yet"
          description="Write down the steps of a job once, then start tasks from it."
          action={
            <Button variant="outline" onClick={add}>
              New playbook
            </Button>
          }
        />
      ) : (
        playbooks.map((playbook) => (
          <DocListRow
            key={playbook._id}
            href={docHref(playbook._id)}
            icon={<DocIcon />}
            name={docLabel(playbook)}
            note={[playbook.usable ? null : "Admins only, so it cannot be copied into tasks", playbook.summary].filter(Boolean).join(" · ")}
            detail={playbook.updatedBy.via ?? playbook.updatedBy.name}
            date={shortDate(playbook.updatedAt)}
            action={playbook.usable ? <NewPlaybookTaskButton playbook={playbook} variant="quiet" /> : null}
          />
        ))
      )}
    </div>
  )
}
