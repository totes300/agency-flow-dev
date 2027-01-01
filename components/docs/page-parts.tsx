"use client"

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useConvex, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { CircleDotIcon, HistoryIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { DocRow } from "@/convex/docs/pages"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocListRow } from "@/components/docs/doc-list-row"
import { DocMenu } from "@/components/docs/doc-menu"
import { HistoryDialog } from "@/components/docs/history/history-dialog"
import { useLibrary } from "@/components/docs/library-provider"
import type { PageTasks } from "@/components/docs/tasks/doc-tasks"
import { HeaderActions } from "@/components/header-actions"
import { CopyNavIcon, LockNavIcon, MoreNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { shortDate } from "@/lib/docs/dates"
import { docHref, docLabel } from "@/lib/docs/places"
import { pluralize } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

export type OpenDoc = NonNullable<FunctionReturnType<typeof api.docs.pages.get>>

/** The open page's "…" in the header, with its history. `first` and `last`: items around those every page has. */
export function PageMenu({
  doc,
  tasks,
  label = "Page menu",
  before,
  first,
  last,
}: {
  doc: OpenDoc
  tasks: PageTasks
  label?: string
  before?: ReactNode
  first?: ReactNode
  last?: ReactNode
}) {
  const convex = useConvex()
  const [showHistory, setShowHistory] = useState(false)
  return (
    <>
      <HeaderActions>
        {before}
        <DocMenu
          doc={doc}
          favorite={doc.favorite}
          adminsOnly={doc.adminsOnly}
          extra={
            <>
              <DropdownMenuSeparator />
              {first}
              {tasks.openCheckboxes > 0 && !doc.archived ? (
                <DropdownMenuItem onSelect={tasks.createAll}>
                  <CircleDotIcon />
                  Create tasks from open checkboxes
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setShowHistory(true)}>
                <HistoryIcon />
                History
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copyMarkdown(convex.query(api.docs.pages.markdown, { docId: doc._id }))}>
                <CopyNavIcon />
                Copy as Markdown
              </DropdownMenuItem>
              {last}
            </>
          }
        >
          <Button variant="quiet" size="icon-sm" aria-label={label}>
            <MoreNavIcon />
          </Button>
        </DocMenu>
      </HeaderActions>
      <HistoryDialog docId={doc._id} canRestore={!doc.archived} open={showHistory} onOpenChange={setShowHistory} />
    </>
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

export function ArchivedNotice({ doc }: { doc: OpenDoc }) {
  const restore = useMutation(api.docs.pages.restore)
  if (!doc.archived) return null
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-ui text-muted-foreground">
      <span className="flex-1">This page is archived.</span>
      <Button variant="outline" size="sm" onClick={() => void restore({ docId: doc._id }).catch((e) => toastError(e, "It could not be restored"))}>
        Restore
      </Button>
    </div>
  )
}

// ─── The quiet line under the title ──────────────────────────────────────────

/** On a private page: who reads it, and the way to let others. */
export function PrivateNote({ doc }: { doc: OpenDoc }) {
  const library = useLibrary()
  if (doc.place.kind !== "private") return null
  return (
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
  )
}

export function LockedNote({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-7 items-center gap-1.5 px-2">
      <LockNavIcon size={14} />
      {children}
    </span>
  )
}

export function LinkedFrom({ doc }: { doc: OpenDoc }) {
  const router = useRouter()
  if (doc.linkedFrom.length === 0) return null
  return (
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
  )
}

export function PagesInside({ rows, more, onMore }: { rows: readonly DocRow[] | undefined; more: boolean; onMore: () => void }) {
  if (!rows || rows.length === 0) return null
  return (
    <section aria-label="Pages inside" className="mt-8 -ml-2 border-t border-border-subtle pt-3">
      {rows.map((page) => (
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
        <Button variant="quiet" size="sm" className="mt-1" onClick={onMore}>
          Show more
        </Button>
      ) : null}
    </section>
  )
}
