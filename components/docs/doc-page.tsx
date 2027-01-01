"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useQuery } from "convex/react"
import type { Editor } from "@tiptap/react"
import { KeyboardIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { CallsPage } from "@/components/docs/calls-page"
import { ChangeMarks } from "@/components/docs/change-marks"
import { AddCommentButton } from "@/components/docs/comments/comments-button"
import { DocComments } from "@/components/docs/comments/doc-comments"
import { PageRuns } from "@/components/docs/comments/page-runs"
import { PageThreads } from "@/components/docs/comments/page-threads"
import { DocTitle } from "@/components/docs/doc-title"
import { DocEditor } from "@/components/docs/editor/doc-editor"
import { DocEditorSlotsContext, useDocEditorSlots, type DocEditorSlots } from "@/components/docs/editor/slots"
import { MeetingLayout } from "@/components/docs/meeting-layout"
import { LinkedFrom, LockedNote, PageMenu, PagesInside, PrivateNote, type OpenDoc } from "@/components/docs/page-parts"
import { OutsideText, type CitedLine } from "@/components/docs/outside-text"
import { ShortcutsDialog } from "@/components/docs/shortcuts-dialog"
import { NewPlaybookTaskButton } from "@/components/playbooks/new-task-button"
import { PlaybooksPage } from "@/components/playbooks/playbooks-page"
import { WhenLine } from "@/components/playbooks/when-line"
import { DocTasks, type PageTasks } from "@/components/docs/tasks/doc-tasks"
import { ThreadPage } from "@/components/docs/thread-page"
import { useChildren } from "@/components/docs/use-children"
import { DocPageSkeleton } from "@/components/docs/doc-page-skeleton"
import { useOpenAt } from "@/components/docs/use-open-at"
import { TrashNotice } from "@/components/trash/trash-notice"
import { useSearchPages } from "@/components/docs/use-search-pages"
import { useLibrary } from "@/components/docs/library-provider"
import { shortDate } from "@/lib/docs/dates"
import { EmptyState } from "@/components/empty-state"
import { ClientsNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { isMail } from "@/lib/docs/mail"
import { useBreadcrumbTrail } from "@/lib/hooks/use-breadcrumb-title"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { docLabel, placeHref, placeKey, trailOf } from "@/lib/docs/places"
import { pluralize } from "@/lib/format"
import { cn } from "@/lib/utils"

/** At once: the editor's own focus waits a frame, and quick typing would still go into the title. */
function focusStart(editor: Editor) {
  editor.view.focus()
  editor.commands.focus("start")
}

/** One page in the library: title, one quiet line, text, then the pages inside it. */
export function DocPage({ docId }: { docId: string }) {
  const doc = useQuery(api.docs.pages.get, { docId })
  const library = useLibrary()
  useBreadcrumbTrail(doc ? trailOf(doc) : [{ label: "Docs", href: "/docs" }], doc ? docLabel(doc) : null)

  // The page's row in the tree is always visible.
  const { reveal } = library
  const path = doc ? JSON.stringify([...(doc.client ? [`client/${doc.client._id}`] : []), placeKey(doc.place), ...doc.above.map((d) => d._id)]) : null
  useEffect(() => {
    if (path) reveal(JSON.parse(path) as string[])
  }, [path, reveal])

  if (doc === undefined) return <DocPageSkeleton />
  if (doc === null) {
    return (
      <EmptyState
        className="h-full"
        art="tornPage"
        title="This page is not here"
        description="It was removed, or you cannot read it."
        action={
          <Button asChild variant="outline">
            <Link href="/docs">Back to Docs</Link>
          </Button>
        }
      />
    )
  }
  if (doc.isPlaybooks && !doc.archived) return <PlaybooksPage docId={doc._id} />
  if (doc.isCalls) return <CallsPage key={doc._id} doc={doc} />
  if (isMail(doc.callSource)) return <ThreadPage key={doc._id} doc={doc} />
  return <DocArticle key={doc._id} doc={doc} />
}

/** `inPlace`: on the client's or project's own page, which shows the pages itself. */
export function DocArticle({ doc, inPlace }: { doc: OpenDoc; inPlace?: boolean }) {
  const [editor, setEditor] = useState<Editor | null>(null)
  const [cited, setCited] = useState<CitedLine | null>(null)
  const outer = useDocEditorSlots()
  const slots = useMemo<DocEditorSlots>(() => ({ ...outer, onCitation: (line) => setCited({ line, at: Date.now() }) }), [outer])
  return (
    <DocEditorSlotsContext.Provider value={slots}>
      <DocTasks docId={doc._id} editor={editor}>
        {(tasks) => (
          <DocComments docId={doc._id} editor={editor} canWrite={!doc.archived}>
            <Article doc={doc} inPlace={inPlace} editor={editor} onEditorReady={setEditor} tasks={tasks} cited={cited} />
          </DocComments>
        )}
      </DocTasks>
    </DocEditorSlotsContext.Provider>
  )
}

function Article({
  doc,
  inPlace,
  editor,
  onEditorReady,
  tasks,
  cited,
}: {
  doc: OpenDoc
  inPlace?: boolean
  editor: Editor | null
  onEditorReady: (editor: Editor | null) => void
  tasks: PageTasks
  cited: CitedLine | null
}) {
  const isAdmin = useIsAdmin()
  const isNew = useSearchParams().has("new")
  const searchPages = useSearchPages(doc._id)
  const changes = useQuery(api.docs.history.changes, { docId: doc._id })
  const [showChanges, setShowChanges] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [empty, setEmpty] = useState(false)
  const ref = useRef<HTMLElement>(null)
  // Enter in the title before the text is there: the cursor goes over as soon as it is.
  // What is typed until then goes with it, and not into the title.
  const early = useRef<string | null>(null)
  const toText = () => {
    early.current = editor ? null : ""
    if (editor) focusStart(editor)
  }
  const catchKey = (key: string) => {
    if (early.current === null) return false
    if (key === "Enter") early.current += "\n"
    else if (key === "Backspace") early.current = early.current.slice(0, -1)
    else if (key.length === 1) early.current += key
    else return false
    return true
  }
  useEffect(() => {
    if (!editor || early.current === null) return
    const now = document.activeElement
    const elsewhere = now instanceof HTMLElement && now !== document.body && !now.matches("textarea[aria-label=Title]") ? now : null
    focusStart(editor)
    early.current.split("\n").forEach((line, i) => {
      if (i > 0) editor.commands.splitBlock()
      if (line) editor.view.dispatch(editor.state.tr.insertText(line))
    })
    early.current = null
    // Gone on with Tab meanwhile: the text gets what was typed, not the focus.
    elsewhere?.focus()
  }, [editor])
  const found = useOpenAt(doc._id, ref)
  const line = found && (!cited || found.at > cited.at) ? found : cited
  const isBrief = doc.kind === "brief"
  const { rows: inside, more, showMore } = useChildren(doc.place, doc._id)

  return (
    <article ref={ref} className={cn("mx-auto w-full max-w-3xl px-4 pt-6 md:px-6", inPlace ? "pb-10 md:pt-8 lg:pb-32" : "pb-32 md:pt-14")}>
      <PageMenu
        doc={doc}
        label={isBrief ? "Brief menu" : "Page menu"}
        before={doc.playbook?.usable ? <NewPlaybookTaskButton playbook={doc} variant="default" /> : null}
        tasks={tasks}
        last={
          <DropdownMenuItem onSelect={() => setShowShortcuts(true)}>
            <KeyboardIcon />
            Keyboard shortcuts
          </DropdownMenuItem>
        }
      />
      <ShortcutsDialog open={showShortcuts} onOpenChange={setShowShortcuts} />
      <TrashNotice doc={doc} />
      {doc.archived || isBrief ? (
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{docLabel(doc)}</h1>
      ) : (
        <DocTitle docId={doc._id} title={doc.title} autoFocus={isNew} onEnter={toText} catchKey={catchKey} onLeaveText={() => (early.current = null)} />
      )}
      {doc.playbook ? <WhenLine docId={doc._id} summary={doc.playbook.summary} readOnly={doc.archived} /> : null}
      <div className="group/meta mt-2 -ml-2 flex flex-wrap items-center text-ui text-muted-foreground">
        <PrivateNote doc={doc} />
        <span className="flex h-7 items-center px-2">
          {doc.callAt ? shortDate(doc.callAt) : `${isBrief ? "Updated" : "Edited"} ${shortDate(doc.updatedAt).replace("Today", "today")} by ${doc.updatedBy.via ?? doc.updatedBy.name}`}
        </span>
        {changes && changes.length > 0 ? (
          <Button variant="link" size="sm" className="px-2" aria-pressed={showChanges} onClick={() => setShowChanges(!showChanges)}>
            {showChanges ? "Hide" : "Show"} {changes.length} {pluralize(changes.length, "change", "changes")}
          </Button>
        ) : null}
        {isBrief && doc.place.kind === "project" && doc.client ? (
          <Button asChild variant="quiet" size="sm">
            <Link href={isAdmin ? `/clients/${doc.client._id}` : placeHref({ kind: "client", clientId: doc.client._id })}>
              <ClientsNavIcon />
              About {doc.client.name}
            </Link>
          </Button>
        ) : null}
        {doc.callPeople ? <span className="flex h-7 items-center px-2">{doc.callPeople}</span> : null}
        {doc.locked ? <LockedNote>{doc.playbook && !doc.archived ? "Admins only, so it cannot be copied into tasks" : "Admins only"}</LockedNote> : null}
        {tasks.total > 0 ? (
          <span className="flex h-7 items-center px-2 tabular-nums">
            {tasks.done} of {tasks.total} {pluralize(tasks.total, "task", "tasks")} done
          </span>
        ) : null}
        <LinkedFrom doc={doc} />
        <AddCommentButton />
      </div>
      <PageRuns />
      <PageThreads />
      <div className="mt-6">
        {editor && showChanges && changes && changes.length > 0 ? <ChangeMarks editor={editor} changes={changes} /> : null}
        <DocEditor
          docId={doc._id}
          placeholder={doc.hasSynced ? "Add your own notes" : "Write, or type / for commands"}
          editable={!doc.archived}
          searchPages={searchPages}
          onEditorReady={onEditorReady}
          onEmptyChange={setEmpty}
        />
        {empty && editor && !isBrief && !doc.playbook && !doc.archived && !doc.hasSynced && inside?.length === 0 ? <MeetingLayout docId={doc._id} editor={editor} /> : null}
      </div>
      <OutsideText docId={doc._id} tasks={tasks} cited={line} />
      <PagesInside rows={inside} more={more} onMore={showMore} />
    </article>
  )
}
