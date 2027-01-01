"use client"

import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useDocComments } from "@/components/docs/comments/doc-comments"
import { filterThreads, writersOf, type Filter } from "@/components/docs/comments/model"
import { DraftCard, ThreadCard } from "@/components/docs/comments/thread-card"
import { EmptyState } from "@/components/empty-state"
import { CloseNavIcon, FilterNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { keyLabel } from "@/components/docs/editor/keys"
import { toastError } from "@/lib/toast-helpers"

const SHOWN: Record<Filter["state"], string> = { open: "Open", resolved: "Resolved", all: "All" }
const EVERYONE = "everyone"

/** Every thread of the page, latest first: beside the text, or from the bottom of the page where it is narrow. */
export function CommentPanel({ docked, left, width, height }: { docked: boolean; left: number; width: number; height: number }) {
  const { setPanelOpen } = useDocComments()
  if (docked) {
    return (
      <aside data-comments aria-label="Comments" className="sticky top-0 flex w-72 shrink-0 xl:w-80 flex-col border-l border-border-subtle print:hidden" style={{ height }}>
        <List title={<h2 className="text-sm font-semibold">Comments</h2>} />
      </aside>
    )
  }
  return (
    // The page stays usable behind it, so its words can be shown.
    <Sheet open modal={false} onOpenChange={setPanelOpen}>
      <SheetContent
        data-comments
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className="right-auto max-h-[60dvh] gap-0 rounded-t-xl"
        // Over this page only, not over the menu and the tree next to it.
        style={{ left, width }}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof Element && event.target.closest("[role=textbox]")) event.preventDefault()
        }}
      >
        <List title={<SheetTitle className="text-sm font-semibold">Comments</SheetTitle>} />
      </SheetContent>
    </Sheet>
  )
}

function List({ title }: { title: React.ReactNode }) {
  const { open, resolved, failed, more, filter, draft, setPanelOpen } = useDocComments()
  const loading = (filter.state !== "resolved" && !open) || (filter.state !== "open" && !resolved)
  const threads = filterThreads(open ?? [], resolved ?? [], filter)
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-4">
        {title}
        <div className="ml-auto flex items-center gap-1">
          <FilterMenu />
          <Button variant="quiet" size="icon-sm" aria-label="Close comments" onClick={() => setPanelOpen(false)}>
            <CloseNavIcon />
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-y-contain px-2 pt-1 pb-6 scrollbar-thin">
        {draft && draft.about !== "page" ? <DraftCard place="panel" /> : null}
        {failed ? (
          <EmptyState art="unplugged" size="sm" title="The comments could not be loaded." description="The page itself is fine. Reload to try again." />
        ) : loading ? (
          <div role="status" aria-label="Loading the comments" className="flex flex-col gap-3 px-3 py-2">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : threads.length > 0 ? (
          threads.map((thread) => <ThreadCard key={thread.id} thread={thread} place="panel" />)
        ) : draft ? null : (
          <EmptyState
            art="pageComment"
            size="sm"
            title={filter.person ? "No comments with this person." : filter.state === "resolved" ? "Nothing resolved yet." : "No comments here."}
            description={
              filter.person || filter.state === "resolved" ? undefined : `Select any text and press ${keyLabel("Mod-Shift-M")}, or comment on the whole page under its title.`
            }
          />
        )}
        {more && !loading ? <p className="px-3 pt-2 text-xs text-muted-foreground">Only the latest ones are shown.</p> : null}
      </div>
    </>
  )
}

function FilterMenu() {
  const { docId, open, resolved, filter, setFilter } = useDocComments()
  const me = useQuery(api.users.current)
  const level = useQuery(api.docs.comments.notifyLevel, { docId })
  const setLevel = useMutation(api.docs.comments.setNotifyLevel)
  const writers = writersOf([...(open ?? []), ...(resolved ?? [])]).filter((writer) => writer.id !== me?._id)
  const person = filter.person === null ? null : filter.person === me?._id ? "me" : writers.find((writer) => writer.id === filter.person)?.name
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="quiet" size="sm" aria-label="Filter the comments">
          <FilterNavIcon />
          {SHOWN[filter.state]}
          {person ? `, ${person}` : ""}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Show</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter.state} onValueChange={(state) => setFilter({ ...filter, state: state as Filter["state"] })}>
          {Object.entries(SHOWN).map(([state, label]) => (
            <DropdownMenuRadioItem key={state} value={state}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>With</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter.person ?? EVERYONE} onValueChange={(id) => setFilter({ ...filter, person: id === EVERYONE ? null : id })}>
          <DropdownMenuRadioItem value={EVERYONE}>Everyone</DropdownMenuRadioItem>
          {me ? <DropdownMenuRadioItem value={me._id}>Me</DropdownMenuRadioItem> : null}
          {writers.map((writer) => (
            <DropdownMenuRadioItem key={writer.id} value={writer.id}>
              <span className="truncate">{writer.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Notify me about this page</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={level}
          onValueChange={(next) => void setLevel({ docId, level: next as "all" | "replies" }).catch((error) => toastError(error, "It could not be changed"))}
        >
          <DropdownMenuRadioItem value="all">All comments</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="replies">Replies and mentions</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
