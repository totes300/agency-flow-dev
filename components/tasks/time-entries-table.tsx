"use client"
import { useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { UserAvatar } from "@/components/user-avatar"
import { Dot } from "@/components/ui/dot"
import { Button } from "@/components/ui/button"
import { firstName, formatMinutes, formatShortDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  LockIcon,
  MoreHorizontalIcon,
  Trash2Icon,
  PencilIcon,
} from "lucide-react"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { formatLockedTooltip } from "@/lib/entry-tooltip"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import type { EntryCloseSnapshot } from "@/convex/lib/types"

// Phase 8 Slice 4 — task-detail Time tab inherits the row-level lock
// treatment from the project Time tab. The shape is wider than the
// minimum: settlement + invoice fields are optional so any callers
// still wiring through the older shape keep working with unlocked
// rendering.
export type TimeEntry = {
  _id: Id<"timeEntries">
  taskId: Id<"tasks">
  userId: Id<"users">
  date: string
  // Wall-clock start (epoch ms) — the edit modal re-anchors it on date change.
  startedAt: number
  durationMinutes: number
  note?: string
  isBillable: boolean
  userName: string
  userImageUrl?: string
  // Entry billing category (sticky). Shown as a column and edited via the modal.
  snapshotCategoryId?: Id<"workCategories">
  invoiceId?: Id<"invoices">
  invoicePrefix?: string
  invoiceNumber?: number
} & EntryCloseSnapshot

// Date | Person | Note | Category | Time | lock/dot | menu
const COL = "grid-cols-[70px_110px_1fr_120px_64px_18px_28px]"

export function TimeEntriesTable({
  entries,
  isAdmin,
  currentUserId,
  categories,
  onEditEntry,
}: {
  entries: TimeEntry[]
  isAdmin: boolean
  currentUserId?: Id<"users">
  categories?: Doc<"workCategories">[]
  /** Open the shared full edit modal for this entry (project-tab parity). */
  onEditEntry: (entry: TimeEntry) => void
}) {
  const removeEntry = useMutation(api.timeEntries.remove)
  const [deleteTarget, setDeleteTarget] = useState<Id<"timeEntries"> | null>(null)

  const categoryMap = new Map(
    (categories ?? []).map((c) => [c._id.toString(), c]),
  )

  async function handleDelete() {
    if (!deleteTarget) return
    try {
      await removeEntry({ id: deleteTarget })
      toast.success("Time entry deleted")
    } catch (err) {
      toastError(err, "Failed to delete")
    } finally {
      setDeleteTarget(null)
    }
  }

  if (entries.length === 0) return null

  return (
    <>
      <div className="-mx-2">
        {/* Header */}
        <div className={`grid ${COL} items-center h-9 gap-x-2 px-2 text-xs text-muted-foreground`}>
          <span>Date</span>
          <span>Person</span>
          <span>Note</span>
          <span>Category</span>
          <span className="text-right">Time</span>
          <span />
          <span />
        </div>

        {/* Rows */}
        {entries.map((entry) => {
          // Close-locked rows (billable or not) are not editable — the
          // server's close guard would reject the patch anyway. Mirroring it
          // keeps the menu from offering Edit/Delete that would error.
          const isLocked = entry.closeStatus !== undefined
          const canEdit =
            !isLocked &&
            (isAdmin || (currentUserId && entry.userId === currentUserId))
          const category = entry.snapshotCategoryId
            ? categoryMap.get(entry.snapshotCategoryId.toString())
            : undefined
          const lockedTooltip = isLocked
            ? formatLockedTooltip({
                closeStatus: entry.closeStatus,
                closeKind: entry.closeKind,
                closePeriodStart: entry.closePeriodStart,
                closePeriodEnd: entry.closePeriodEnd,
                closedAt: entry.closedAt,
                invoicePrefix: entry.invoicePrefix,
                invoiceNumber: entry.invoiceNumber,
              })
            : null

          return (
            <div
              key={entry._id}
              data-locked={isLocked || undefined}
              className={cn(
                `group/entry grid ${COL} items-center h-10 gap-x-2 rounded-lg px-2 transition-colors hover:bg-muted-subtle`,
                // Mirrors the project Time tab's locked treatment so a
                // row reads identically across surfaces.
                isLocked && "opacity-70",
              )}
            >
              {/* Date */}
              <span className="text-ui text-foreground">{formatShortDate(entry.date)}</span>

              {/* Person */}
              <div className="flex items-center gap-1.5 min-w-0">
                <UserAvatar size="xs" name={entry.userName} imageUrl={entry.userImageUrl} />
                <span className="text-ui text-foreground truncate">{firstName(entry.userName)}</span>
              </div>

              {/* Note */}
              <span className="text-ui text-muted-foreground truncate">
                {entry.note}
              </span>

              {/* Category */}
              <div className="min-w-0">
                {category ? <span className="block truncate text-ui text-muted-foreground">{category.name}</span> : null}
              </div>

              {/* Duration */}
              <span className="text-ui text-foreground text-right tabular-nums">
                {formatMinutes(entry.durationMinutes)}
              </span>

              {/* Lock or billable dot — `🔒` wins when the row is
                  locked (overrides the dot, since a locked entry's
                  billability is no longer actionable from this row). */}
              <div className="flex items-center justify-center">
                {isLocked ? (
                  lockedTooltip ? (
                    <TooltipProvider delayDuration={150}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <LockIcon
                            className="size-3 text-muted-foreground"
                            aria-label="Locked"
                          />
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          {lockedTooltip}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ) : (
                    <LockIcon
                      className="size-3 text-muted-foreground"
                      aria-label="Locked"
                    />
                  )
                ) : (
                  <Dot
                    size="sm"
                    tone={entry.isBillable ? "success" : "empty"}
                    title={entry.isBillable ? "Billable" : "Non-billable"}
                    aria-label={entry.isBillable ? "Billable" : "Non-billable"}
                  />
                )}
              </div>

              {/* Actions */}
              <div className="flex items-center justify-center">
                {canEdit ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        aria-label="Time entry actions"
                        variant="quiet"
                        size="icon-xs"
                        className="reveal group-hover/entry:opacity-100"
                      >
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-32">
                      <DropdownMenuItem onClick={() => onEditEntry(entry)}>
                        <PencilIcon />
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setDeleteTarget(entry._id)}
                      >
                        <Trash2Icon />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <span />
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this time entry?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
