"use client"

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocContent } from "@/components/docs/editor/doc-content"
import { ShownTasks } from "@/components/docs/tasks/shown-tasks"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { UNDO_MS } from "@/components/task-view/use-set-status"
import { shortDate } from "@/lib/docs/dates"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

type Version = FunctionReturnType<typeof api.docs.history.versions>[number]

/** As many as the server lists (convex/docs/history.ts). */
const VERSIONS_SHOWN = 100

/** Why a text was kept: what came right after it. */
const KEPT: Record<Version["reason"], string> = {
  typing: "Before later edits",
  agent: "Before an agent changed it",
  restore: "Before restoring",
}

const timeOf = (at: number) => `${shortDate(at)}, ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`

/** Earlier texts of a page: look at one, and bring it back. */
export function HistoryDialog({ docId, canRestore, open, onOpenChange }: { docId: Id<"docs">; canRestore: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>History</DialogTitle>
          <DialogDescription>Earlier texts of this page, also the ones before an agent changed something.</DialogDescription>
        </DialogHeader>
        {open ? <Versions docId={docId} canRestore={canRestore} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function Versions({ docId, canRestore, onClose }: { docId: Id<"docs">; canRestore: boolean; onClose: () => void }) {
  const restore = useMutation(api.docs.history.restore)
  const versions = useQuery(api.docs.history.versions, { docId })
  const [picked, setPicked] = useState<Id<"docVersions"> | null>(null)
  const [saving, setSaving] = useState(false)
  // The first one shown stays: a version kept meanwhile must not take its place under "Restore".
  if (!picked && versions?.[0]) setPicked(versions[0]._id)
  const shownId = picked ?? versions?.[0]?._id
  const shown = useQuery(api.docs.history.version, shownId ? { versionId: shownId } : "skip")

  if (versions === undefined) return <Skeleton className="h-40" />
  if (versions.length === 0) return <p className="py-6 text-center text-ui text-muted-foreground">No earlier version yet. The first one is kept with the next edits.</p>

  const bringBack = async (versionId: Id<"docVersions">) => {
    setSaving(true)
    try {
      // The text just replaced is kept as a version of its own: Undo brings that one back.
      const replaced = await restore({ versionId })
      toast(replaced ? "Restored" : "The page says this already", {
        duration: UNDO_MS,
        action: replaced
          ? { label: "Undo", onClick: () => void restore({ versionId: replaced }).catch((e) => toastError(e, "It could not be undone")) }
          : undefined,
      })
      onClose()
    } catch (error) {
      toastError(error, "It could not be restored")
      setSaving(false)
    }
  }

  return (
    <div className="grid min-h-0 flex-1 gap-4 overflow-hidden max-sm:grid-rows-[minmax(0,1fr)_minmax(0,2fr)] sm:grid-cols-[14rem_minmax(0,1fr)]">
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto" aria-label="Versions">
        {versions.map((v) => (
          <li key={v._id}>
            <button
              type="button"
              aria-pressed={v._id === shownId}
              onClick={() => setPicked(v._id)}
              className={cn("focus-ring w-full rounded-md px-2 py-1.5 text-left text-ui hover:bg-accent", v._id === shownId && "bg-accent")}
            >
              <span className="block">{KEPT[v.reason]}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {timeOf(v.createdAt)}, {v.by}
              </span>
            </button>
          </li>
        ))}
        {versions.length >= VERSIONS_SHOWN ? <li className="px-2 py-1.5 text-xs text-muted-foreground">Only the newest {VERSIONS_SHOWN} are listed.</li> : null}
      </ul>
      <div className="flex min-h-0 flex-col gap-3">
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg bg-muted px-4 py-3" aria-busy={shown === undefined}>
          {shown === undefined ? <Skeleton className="h-24" /> : shown === null ? <p className="text-ui text-muted-foreground">This version is not here any more.</p> : (
            <ShownTasks docId={docId} content={shown.content} readOnly>
              <DocContent content={shown.content} />
            </ShownTasks>
          )}
        </div>
        {canRestore && shownId ? (
          <Button className="self-end" size="sm" disabled={saving || !shown} onClick={() => void bringBack(shownId)}>
            Restore this version
          </Button>
        ) : null}
      </div>
    </div>
  )
}
