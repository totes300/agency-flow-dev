"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useConvex, useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import type { Editor } from "@tiptap/react"
import { CircleDotIcon, HistoryIcon, KeyboardIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { ChangeMarks } from "@/components/docs/change-marks"
import { AddCommentButton } from "@/components/docs/comments/comments-button"
import { DocComments } from "@/components/docs/comments/doc-comments"
import { PageRuns } from "@/components/docs/comments/page-runs"
import { PageThreads } from "@/components/docs/comments/page-threads"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocListRow } from "@/components/docs/doc-list-row"
import { DocMenu } from "@/components/docs/doc-menu"
import { DocTitle } from "@/components/docs/doc-title"
import { DocEditor } from "@/components/docs/editor/doc-editor"
import { DocEditorSlotsContext, useDocEditorSlots, type DocEditorSlots } from "@/components/docs/editor/slots"
import { HistoryDialog } from "@/components/docs/history/history-dialog"
import { MeetingLayout } from "@/components/docs/meeting-layout"
import { MailTexts } from "@/components/docs/mail-texts"
import { OutsideText, type CitedLine } from "@/components/docs/outside-text"
import { ShortcutsDialog } from "@/components/docs/shortcuts-dialog"
import { NewPlaybookTaskButton } from "@/components/playbooks/new-task-button"
import { PlaybooksPage } from "@/components/playbooks/playbooks-page"
import { WhenLine } from "@/components/playbooks/when-line"
import { DocTasks, type PageTasks } from "@/components/docs/tasks/doc-tasks"
import { useChildren } from "@/components/docs/use-children"
import { DocPageSkeleton } from "@/components/docs/doc-page-skeleton"
import { useOpenAt } from "@/components/docs/use-open-at"
import { useSearchPages } from "@/components/docs/use-search-pages"
import { useLibrary } from "@/components/docs/library-provider"
import { shortDate } from "@/lib/docs/dates"
import { EmptyState } from "@/components/empty-state"
import { HeaderActions } from "@/components/header-actions"
import { ClientsNavIcon, CopyNavIcon, LockNavIcon, MoreNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { isMail } from "@/lib/docs/mail"
import { useBreadcrumbTrail } from "@/lib/hooks/use-breadcrumb-title"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { docHref, docLabel, placeHref, placeKey, trailOf } from "@/lib/docs/places"
import { pluralize } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

export type OpenDoc = NonNullable<FunctionReturnType<typeof api.docs.pages.get>>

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
  const library = useLibrary()
  const router = useRouter()
  const isAdmin = useIsAdmin()
  const isNew = useSearchParams().has("new")
  const searchPages = useSearchPages(doc._id)
  const changes = useQuery(api.docs.history.changes, { docId: doc._id })
  const [showChanges, setShowChanges] = useState(false)
  const [dialog, setDialog] = useState<"history" | "shortcuts" | null>(null)
  const [empty, setEmpty] = useState(false)
  const convex = useConvex()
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
  const restore = useMutation(api.docs.pages.restore)
  const { rows: inside, more, showMore } = useChildren(doc.place, doc._id)

  return (
    <article ref={ref} className={cn("mx-auto w-full max-w-3xl px-4 pt-6 md:px-6", inPlace ? "pb-10 md:pt-8 lg:pb-32" : "pb-32 md:pt-14")}>
      <HeaderActions>
        {doc.playbook?.usable ? <NewPlaybookTaskButton playbook={doc} variant="default" /> : null}
        <DocMenu
          doc={doc}
          favorite={doc.favorite}
          adminsOnly={doc.adminsOnly}
          extra={
            <>
              <DropdownMenuSeparator />
              {tasks.openCheckboxes > 0 && !doc.archived ? (
                <DropdownMenuItem onSelect={tasks.createAll}>
                  <CircleDotIcon />
                  Create tasks from open checkboxes
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setDialog("history")}>
                <HistoryIcon />
                History
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copyMarkdown(convex.query(api.docs.pages.markdown, { docId: doc._id }))}>
                <CopyNavIcon />
                Copy as Markdown
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("shortcuts")}>
                <KeyboardIcon />
                Keyboard shortcuts
              </DropdownMenuItem>
            </>
          }
        >
          <Button variant="quiet" size="icon-sm" aria-label={isBrief ? "Brief menu" : "Page menu"}>
            <MoreNavIcon />
          </Button>
        </DocMenu>
      </HeaderActions>
      <HistoryDialog docId={doc._id} canRestore={!doc.archived} open={dialog === "history"} onOpenChange={(open) => setDialog(open ? "history" : null)} />
      <ShortcutsDialog open={dialog === "shortcuts"} onOpenChange={(open) => setDialog(open ? "shortcuts" : null)} />
      {doc.archived ? (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-ui text-muted-foreground">
          <span className="flex-1">This page is archived.</span>
          <Button variant="outline" size="sm" onClick={() => void restore({ docId: doc._id }).catch((e) => toastError(e, "It could not be restored"))}>
            Restore
          </Button>
        </div>
      ) : null}
      {doc.archived || isBrief ? (
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{docLabel(doc)}</h1>
      ) : (
        <DocTitle docId={doc._id} title={doc.title} autoFocus={isNew} onEnter={toText} catchKey={catchKey} onLeaveText={() => (early.current = null)} />
      )}
      {doc.playbook ? <WhenLine docId={doc._id} summary={doc.playbook.summary} readOnly={doc.archived} /> : null}
      <div className="group/meta mt-2 -ml-2 flex flex-wrap items-center text-ui text-muted-foreground">
        {doc.place.kind === "private" ? (
          <>
            <span className="flex h-7 items-center gap-1.5 px-2">
              <LockNavIcon size={14} />
              Only you
            </span>
            {doc.archived ? null : (
              <Button variant="quiet" size="sm" onClick={() => library.askMove(doc)}>
                Move to…
              </Button>
            )}
          </>
        ) : null}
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
        {doc.writers.length > 0 ? <span className="flex h-7 items-center px-2">From {doc.writers.join(", ")}</span> : null}
        {doc.callPeople ? <span className="flex h-7 items-center px-2">{doc.writers.length > 0 ? "To " : ""}{doc.callPeople}</span> : null}
        {doc.locked ? (
          <span className="flex h-7 items-center gap-1.5 px-2">
            <LockNavIcon size={14} />
            {doc.playbook && !doc.archived ? "Admins only, so it cannot be copied into tasks" : "Admins only"}
          </span>
        ) : null}
        {tasks.total > 0 ? (
          <span className="flex h-7 items-center px-2 tabular-nums">
            {tasks.done} of {tasks.total} {pluralize(tasks.total, "task", "tasks")} done
          </span>
        ) : null}
        {doc.linkedFrom.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="quiet" size="sm">
                Linked from {doc.linkedFrom.length} {pluralize(doc.linkedFrom.length, "page", "pages")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              {doc.linkedFrom.map((from) => (
                <DropdownMenuItem key={from._id} onSelect={() => router.push(docHref(from._id))}>
                  <DocIcon />
                  <span className="truncate">{docLabel(from)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <AddCommentButton />
      </div>
      <PageRuns />
      <PageThreads />
      <div className="mt-6">
        {editor && showChanges && changes && changes.length > 0 ? <ChangeMarks editor={editor} changes={changes} /> : null}
        <DocEditor
          docId={doc._id}
          placeholder={doc.hasSynced ? "Add your own notes" : doc.isCalls ? "Every call and email of this project lands here" : "Write, or type / for commands"}
          editable={!doc.archived}
          searchPages={searchPages}
          onEditorReady={onEditorReady}
          onEmptyChange={setEmpty}
        />
        {empty && editor && !isBrief && !doc.isCalls && !doc.playbook && !doc.archived && !doc.hasSynced && inside?.length === 0 ? <MeetingLayout docId={doc._id} editor={editor} /> : null}
      </div>
      {isMail(doc.callSource) ? <MailTexts docId={doc._id} tasks={tasks} /> : <OutsideText docId={doc._id} tasks={tasks} cited={line} />}
      {inside && inside.length > 0 ? (
        <section aria-label="Pages inside" className="mt-8 -ml-2 border-t border-border-subtle pt-3">
          {inside.map((page) => (
            <DocListRow
              key={page._id}
              href={docHref(page._id)}
              icon={<DocIcon source={page.callSource} />}
              name={docLabel(page)}
              detail={page.updatedBy.via ?? page.updatedBy.name}
              date={shortDate(page.callAt ?? page.updatedAt)}
            />
          ))}
          {more ? (
            <Button variant="quiet" size="sm" className="mt-1" onClick={showMore}>
              Show more
            </Button>
          ) : null}
        </section>
      ) : null}
    </article>
  )
}

/** Safari copies only while the click still counts, so the clipboard gets the promise. */
function copyMarkdown(text: Promise<string>) {
  const blob = text.then((t) => new Blob([t], { type: "text/plain" }))
  navigator.clipboard
    .write([new ClipboardItem({ "text/plain": blob })])
    .then(() => toast("Copied as Markdown"))
    .catch((e) => toastError(e, "It could not be copied"))
}
