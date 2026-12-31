"use client"

import { useRef } from "react"
import { useDocComments } from "@/components/docs/comments/doc-comments"
import { PageRuns } from "@/components/docs/comments/page-runs"
import { PageThreads } from "@/components/docs/comments/page-threads"
import { useLibrary } from "@/components/docs/library-provider"
import { PageMenu, type OpenDoc } from "@/components/docs/page-parts"
import { SourceHead, SourcePage } from "@/components/docs/source-page"
import type { PageTasks } from "@/components/docs/tasks/doc-tasks"
import { useOpenAt } from "@/components/docs/use-open-at"
import { CommentNavIcon, PlusNavIcon } from "@/components/icons/nav-icons"
import { CallsList } from "@/components/mails/calls-list"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"

/** "Calls and emails" of a project or client: a mailbox to look through and to search. */
export function CallsPage({ doc }: { doc: OpenDoc }) {
  const ref = useRef<HTMLElement>(null)
  useOpenAt(doc._id, ref)
  return (
    <SourcePage doc={doc}>
      {(tasks, notes) => (
        <article ref={ref} className="mx-auto w-full max-w-3xl px-4 pt-6 pb-20 md:px-9 md:pt-8">
          <CallsMenu doc={doc} tasks={tasks} />
          <SourceHead doc={doc} />
          {/* What people wrote on it stands over the list: nobody gets to the end of that. */}
          <PageRuns />
          <PageThreads />
          {notes}
          {doc.archived ? null : (
            <div className="mt-4.5">
              <CallsList docId={doc._id} about={doc.place.kind === "client" ? "client" : "project"} />
            </div>
          )}
        </article>
      )}
    </SourcePage>
  )
}

function CallsMenu({ doc, tasks }: { doc: OpenDoc; tasks: PageTasks }) {
  const library = useLibrary()
  const { canWrite, startOnPage } = useDocComments()
  return (
    <PageMenu
      doc={doc}
      tasks={tasks}
      first={
        canWrite ? (
          <>
            <DropdownMenuItem onSelect={() => void library.createPage(doc.place, doc._id)}>
              <PlusNavIcon />
              Add a page inside
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={startOnPage}>
              <CommentNavIcon />
              Add comment
            </DropdownMenuItem>
          </>
        ) : null
      }
    />
  )
}
