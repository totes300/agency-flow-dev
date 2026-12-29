"use client"

import { useId, useMemo, useRef, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import { CircleCheckIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { ApprovalCard, Warning } from "@/components/workflows/approvals/approval-card"
import { useDecide, type ReadEmails } from "@/components/workflows/approvals/use-decide"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { DECIDE_AT_ONCE_MAX, plural } from "@/convex/workflows/model"
import { useNow } from "@/lib/hooks/use-now"
import { useRowSelection } from "@/lib/hooks/use-row-selection"
import { sharedBlock, wordsKey, type Approval } from "@/lib/workflows/approvals"

const PAGE = 30
const LIST_CLASS = "mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-1 outline-none"

/** The emails that wait for somebody's OK, the oldest first: read, change, send or skip, one or several. */
export function ApprovalsView() {
  const { results, status, loadMore } = usePaginatedQuery(api.workflowMessages.listAsking, {}, { initialNumItems: PAGE })
  const now = useNow()
  const { isBusy, send, skip } = useDecide()
  const [edited, setEdited] = useState<{ approval: Approval; at: number } | null>(null)
  const editingId = edited?.approval._id ?? null
  // Somebody else may have decided about it meanwhile. It stays where it was, with the words that were typed.
  const isEditedHere = results.some(({ _id }) => _id === editingId)
  const shown = edited && !isEditedHere ? results.toSpliced(edited.at, 0, edited.approval) : results
  const blockedId = useId()
  const block = sharedBlock(results)
  const [toSkip, setToSkip] = useState<ReadEmails | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // The one being changed is not sent with the others: its new words are not saved yet.
  const selectable = useMemo(() => results.filter(({ _id }) => _id !== editingId).map(wordsKey), [results, editingId])
  const selection = useRowSelection(selectable)
  const chosen = results.filter((approval) => selection.selectedIds.has(wordsKey(approval)))
  const sendable = chosen.filter(({ blocked }) => blocked === null)
  const isTooMany = chosen.length > DECIDE_AT_ONCE_MAX

  const decide = async (act: (emails: ReadEmails) => Promise<void>, emails: ReadEmails) => {
    await act(emails)
    // The card that had the focus is gone.
    if (document.activeElement === document.body) list.current?.focus({ preventScroll: true })
  }

  if (status === "LoadingFirstPage" && !edited) return <ApprovalsSkeleton />
  if (status === "Exhausted" && shown.length === 0) {
    return <EmptyState className="h-full" icon={CircleCheckIcon} title="Nothing waits for your OK" description="Emails to clients show up here before they are sent." />
  }
  return (
    <div ref={list} tabIndex={-1} role="group" aria-label="Emails that wait for an OK" className={LIST_CLASS}>
      {results.length > 1 ? (
        <div className="sticky top-0 z-10 flex min-h-11 flex-wrap items-center gap-2 bg-background px-4 py-2">
          <label className="flex items-center gap-2 text-ui">
            <Checkbox checked={selection.headerState === "all" ? true : selection.headerState === "some" ? "indeterminate" : false} onCheckedChange={selection.toggleAllVisible} />
            {chosen.length > 0 ? `${chosen.length} chosen` : "Choose all"}
          </label>
          {isTooMany ? <span role="status" className="text-ui text-warning">Choose at most {DECIDE_AT_ONCE_MAX} at once.</span> : null}
          {sendable.length < chosen.length ? <span className="text-ui text-muted-foreground">{chosen.length - sendable.length} cannot be sent.</span> : null}
          {chosen.length > 0 ? (
            <div className="ml-auto flex items-center gap-2">
              <Button variant="quiet" size="sm" disabled={isBusy || isTooMany} onClick={() => setToSkip(chosen)}>
                Skip {chosen.length}
              </Button>
              <Button size="sm" disabled={isBusy || isTooMany || sendable.length === 0} onClick={() => void decide(send, sendable)}>
                Send {sendable.length}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {block ? <Warning id={blockedId}>{block}</Warning> : null}
      <ul className="flex flex-col gap-3">
        {shown.map((approval, at) => (
          <li key={approval._id}>
            <ApprovalCard
              approval={approval}
              now={now}
              isBusy={isBusy}
              choice={results.length > 1 ? { isChosen: chosen.includes(approval), onToggle: () => selection.toggle(wordsKey(approval)) } : null}
              isEditing={approval._id === editingId}
              isGone={approval._id === editingId && !isEditedHere && status !== "LoadingFirstPage"}
              sharedBlockId={block ? blockedId : undefined}
              onEdit={editingId === null ? () => setEdited({ approval, at }) : null}
              onEdited={() => setEdited(null)}
              onSend={() => void decide(send, [approval])}
              onSkip={() => setToSkip([approval])}
            />
          </li>
        ))}
      </ul>
      {status === "Exhausted" ? null : (
        <Button variant="outline" size="sm" className="self-center" disabled={status === "LoadingMore"} onClick={() => loadMore(PAGE)}>
          Load more
        </Button>
      )}
      <ConfirmDialog
        open={toSkip !== null}
        onOpenChange={(open) => !open && setToSkip(null)}
        title={toSkip?.length === 1 ? "Skip this email?" : `Skip ${plural(toSkip?.length ?? 0, "email")}?`}
        description="It is never sent, and this cannot be undone. The workflow goes on with its next step."
        confirmLabel="Skip"
        variant="destructive"
        onConfirm={() => toSkip && void decide(skip, toSkip)}
      />
    </div>
  )
}

function ApprovalsSkeleton() {
  return (
    <div className={LIST_CLASS} aria-busy="true" aria-label="Loading">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-28 rounded-lg" />
          <Skeleton className="h-7 w-32 rounded-md" />
        </div>
      ))}
    </div>
  )
}
