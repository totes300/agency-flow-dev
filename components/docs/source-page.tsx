"use client"

import { useState, type ReactNode } from "react"
import type { Editor } from "@tiptap/react"
import { AddCommentButton } from "@/components/docs/comments/comments-button"
import { DocComments } from "@/components/docs/comments/doc-comments"
import { PageRuns } from "@/components/docs/comments/page-runs"
import { PageThreads } from "@/components/docs/comments/page-threads"
import { DocTitle } from "@/components/docs/doc-title"
import { DocEditor } from "@/components/docs/editor/doc-editor"
import { TrashNotice } from "@/components/trash/trash-notice"
import { LinkedFrom, LockedNote, PagesInside, PrivateNote, type OpenDoc } from "@/components/docs/page-parts"
import { DocTasks, type PageTasks } from "@/components/docs/tasks/doc-tasks"
import { useChildren } from "@/components/docs/use-children"
import { useSearchPages } from "@/components/docs/use-search-pages"
import { NO_SUBJECT } from "@/lib/docs/mail"
import { docLabel } from "@/lib/docs/places"

/** A page that shows what came from outside. Its own text is there only when somebody wrote one before. */
export function SourcePage({ doc, children }: { doc: OpenDoc; children: (tasks: PageTasks, notes: ReactNode) => ReactNode }) {
  const [editor, setEditor] = useState<Editor | null>(null)
  // Somebody who empties the notes can still go on writing.
  const [hasNotes, setHasNotes] = useState(doc.hasNotes === true)
  if (doc.hasNotes && !hasNotes) setHasNotes(true)
  return (
    <DocTasks docId={doc._id} editor={editor}>
      {(tasks) => (
        <DocComments docId={doc._id} editor={editor} hasText={hasNotes} canWrite={!doc.archived}>
          {children(tasks, hasNotes ? <Notes doc={doc} onEditorReady={setEditor} /> : null)}
        </DocComments>
      )}
    </DocTasks>
  )
}

function Notes({ doc, onEditorReady }: { doc: OpenDoc; onEditorReady: (editor: Editor | null) => void }) {
  const searchPages = useSearchPages(doc._id)
  return (
    // No more room than they take: nothing asks for a longer text here.
    <section aria-label="Notes" className="mt-6 [&_.doc-text]:min-h-0!">
      <DocEditor docId={doc._id} placeholder="Add your own notes" editable={!doc.archived} searchPages={searchPages} onEditorReady={onEditorReady} />
    </section>
  )
}

/** The name over a list or a thread, and one quiet line: `line`, and who may read it when that is not everybody around. */
export function SourceHead({ doc, line }: { doc: OpenDoc; line?: ReactNode }) {
  const hasLine = line !== undefined || doc.locked || doc.place.kind === "private" || doc.linkedFrom.length > 0
  // Without a title the field is empty, so that typing gives it one.
  const title = doc.title.trim() ? docLabel(doc) : ""
  return (
    <header>
      <TrashNotice doc={doc} />
      {doc.archived ? (
        <h1 dir="auto" className="text-xl font-semibold tracking-tight">{docLabel(doc)}</h1>
      ) : (
        <DocTitle docId={doc._id} title={title === NO_SUBJECT ? "" : title} placeholder={docLabel({ ...doc, title: "" })} size="sm" />
      )}
      {hasLine ? (
        <div className="-ml-2 flex flex-wrap items-center text-ui text-muted-foreground">
          {line === undefined ? null : <div className="flex min-h-7 min-w-0 items-center px-2">{line}</div>}
          <PrivateNote doc={doc} />
          {doc.locked ? <LockedNote>Admins only</LockedNote> : null}
          <LinkedFrom doc={doc} />
        </div>
      ) : null}
    </header>
  )
}

/** What people here added to a thread: comments, notes and pages. It stands under the emails. */
export function SourceExtras({ doc, notes }: { doc: OpenDoc; notes: ReactNode }) {
  const { rows, more, showMore } = useChildren(doc.place, doc._id)
  return (
    <div className="group/meta mt-6">
      <PageRuns />
      <PageThreads />
      <div className="mt-2 -ml-2">
        <AddCommentButton />
      </div>
      {notes}
      <PagesInside rows={rows} more={more} onMore={showMore} />
    </div>
  )
}
