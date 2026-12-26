"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { EntryCloseSnapshot } from "@/convex/lib/types"
import { entryStatus } from "@/convex/lib/entryStatus"
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TaskTitleButton } from "@/components/task-title-button"
import { TimeEntryHoursCell } from "@/components/projects/time-entry-hours-cell"
import { UserAvatar } from "@/components/user-avatar"
import { BillingStatusBadge } from "@/components/billing-status-badge"
import { ReopenPeriodDialog } from "@/components/projects/reopen-period-dialog"
import { invoiceHref } from "@/components/billing/period-actions"
import { formatLockedTooltip } from "@/lib/entry-tooltip"
import { formatCurrency, formatInvoiceDate, formatInvoiceNumber } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import {
  ArrowUpRightIcon,
  BanIcon,
  DollarSignIcon,
  CalendarIcon,
  MoreHorizontalIcon,
  PanelRightOpenIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react"

// Close fields come from the shared `EntryCloseSnapshot` so the Convex row
// types and this component-side row stay in lock-step.
//
// `ProjectTimeTableRow` is the table's OWN structural contract — only fields
// the table actually renders or derives from. Callers with richer rows
// (`TimeEntryRow`) satisfy it without fabricating data.
export type ProjectTimeTableRow = EntryCloseSnapshot & {
  _id: Id<"timeEntries">
  taskId: Id<"tasks">
  taskTitle: string
  userId: Id<"users">
  userName: string
  userImageUrl: string | undefined
  date: string
  /** Wall-clock start in epoch ms — used by the edit modal to keep
   *  date/startedAt consistent when the user moves an entry to a new date. */
  startedAt: number
  durationMinutes: number
  note: string | undefined
  isBillable: boolean
  /** Money comes from the server for admins only (convex/lib/moneyVisibility.ts). */
  billableRate?: number
  workCategoryId: Id<"workCategories"> | undefined
  workCategoryName: string | undefined
  workCategoryColor: string | undefined
  invoiceId: Id<"invoices"> | undefined
  invoicePrefix: string | undefined
  invoiceNumber: number | undefined
  invoiceStatus: "draft" | "invoiced" | "paid" | "void" | undefined
  invoiceDueDate: string | undefined
  /** Ledger value, server-computed. The UI renders it and never multiplies a rate itself. */
  amount?: number | null
}

/** Project Time tab row — the table contract plus Time-tab-only fields. */
export type TimeEntryRow = Omit<ProjectTimeTableRow, "amount"> & {
  costRate?: number
  /** Ledger value (minutes × rate snapshot), server-computed; admins only. */
  amount?: number
}

/** T&M billable + open (not closed) entries are the only rows that can be selected. */
function isSelectable(row: ProjectTimeTableRow, selectable: boolean): boolean {
  return selectable && row.isBillable && row.closeStatus === undefined
}

export type ProjectTimeTableProps<T extends ProjectTimeTableRow = ProjectTimeTableRow> = {
  entries: T[]
  selectedIds: Set<string>
  /** Receives the full row, not just the id, so the parent can stash the
   *  row data alongside the selection — lets the Time tab keep a row selected
   *  even after the current filter hides it. */
  onToggle: (row: T) => void
  /**
   * Toggle every selectable row in `entries` (this table's own slice — in
   * grouped view that's one group). The parent owns the Set and folds these
   * rows in/out without touching rows from other groups.
   */
  onSelectAllVisible: (selectAll: boolean, rows: T[]) => void
  /** True when checkboxes should render (admin + T&M). */
  selectable: boolean
  showAmounts: boolean
  currency: string
  timezone: string
  isAdmin: boolean
  /** Used by the reopen-period dialog on Closed retainer rows. */
  projectId: Id<"projects">
  currentUserId: Id<"users"> | undefined
  onEdit: (entryId: Id<"timeEntries">) => void
  /** Opens the task detail (?detail=taskId drawer/modal) for the row's task. */
  onOpenTask: (taskId: Id<"tasks">) => void
  /** Task currently open in the detail view — its rows get a subtle highlight. */
  activeTaskId?: string | null
}

export function ProjectTimeTable<T extends ProjectTimeTableRow>({
  entries,
  selectedIds,
  onToggle,
  onSelectAllVisible,
  selectable,
  showAmounts,
  currency,
  // `timezone` is part of the shared prop bag for the table's callers
  // but Slice 4 dropped the only consumer (the InvoiceStatusBadge that
  // computed past due against today). Kept on the props type so the
  // grouped + flat call sites can spread `sharedTableProps` without
  // having to fork.
  isAdmin,
  projectId,
  currentUserId,
  onEdit,
  onOpenTask,
  activeTaskId,
}: ProjectTimeTableProps<T>) {
  const selectableRows = entries.filter((r) => isSelectable(r, selectable))
  const allSelected = selectableRows.length > 0 && selectableRows.every((r) => selectedIds.has(r._id))
  const someSelected = selectableRows.some((r) => selectedIds.has(r._id)) && !allSelected

  return (
    <Table variant="list" className="min-w-272 table-fixed">
      <TableHeader>
        <TableRow>
          {selectable && (
            <TableHead className="w-10">
              <Checkbox
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={(checked) => onSelectAllVisible(checked === true, entries)}
                aria-label="Select all visible entries"
                disabled={selectableRows.length === 0}
              />
            </TableHead>
          )}
          <TableHead className="w-28">Date</TableHead>
          <TableHead className="w-40">Member</TableHead>
          <TableHead>Task</TableHead>
          <TableHead className="w-40">Category</TableHead>
          <TableHead className="w-32">Status</TableHead>
          <TableHead className="w-20 text-right">Hours</TableHead>
          {showAmounts && <TableHead className="w-20 text-right">Rate</TableHead>}
          {showAmounts && <TableHead className="w-24 text-right">Amount</TableHead>}
          <TableHead className="w-10" aria-label="Row actions" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((row) => (
          <TimeEntryTableRow
            key={row._id}
            row={row}
            selected={selectedIds.has(row._id)}
            onToggle={onToggle}
            selectable={selectable}
            showAmounts={showAmounts}
            currency={currency}
            canEdit={isAdmin || row.userId === currentUserId}
            isAdmin={isAdmin}
            projectId={projectId}
            onEdit={onEdit}
            onOpenTask={onOpenTask}
            isActive={activeTaskId != null && row.taskId === activeTaskId}
          />
        ))}
      </TableBody>
    </Table>
  )
}

function TimeEntryTableRow<T extends ProjectTimeTableRow>({
  row,
  selected,
  onToggle,
  selectable,
  showAmounts,
  currency,
  canEdit,
  isAdmin,
  projectId,
  onEdit,
  onOpenTask,
  isActive,
}: {
  row: T
  selected: boolean
  onToggle: (row: T) => void
  selectable: boolean
  showAmounts: boolean
  currency: string
  canEdit: boolean
  isAdmin: boolean
  projectId: Id<"projects">
  onEdit: (entryId: Id<"timeEntries">) => void
  onOpenTask: (taskId: Id<"tasks">) => void
  isActive: boolean
}) {
  const rowSelectable = isSelectable(row, selectable)
  const amount = row.amount ?? 0
  // Phase 8 Slice 4 — row state via `entryStatus()` (single source of
  // truth, same derivation `listProjectEntries` filters on). Locked
  // rows (Draft + Closed) get a unified visual treatment — 72% opacity
  // + 🔒 marker on the badge — so the eye can skip them when scanning
  // for actionable work.
  const status = entryStatus(row)
  const isLocked = status === "draft" || status === "closed"

  return (
    <TableRow
      className={cn(
        "group/row",
        rowSelectable && "cursor-pointer",
        // 72% opacity per parent PRD § UI Changes → Time entry list.
        // The dropdown menu portal stays at full opacity so the action
        // menu remains readable when the user reaches for it.
        isLocked && "opacity-70",
      )}
      data-selectable={rowSelectable || undefined}
      data-locked={isLocked || undefined}
      // Rows of the task open in the detail view stay marked (list variant), so
      // the eye keeps its anchor while editing in the side peek.
      data-active={isActive || undefined}
      onClick={() => {
        if (rowSelectable) onToggle(row)
      }}
    >
      {selectable && (
        <TableCell onClick={(e) => e.stopPropagation()}>
          {rowSelectable ? (
            <Checkbox checked={selected} onCheckedChange={() => onToggle(row)} aria-label={`Select entry on ${row.date}`} />
          ) : null}
        </TableCell>
      )}
      <TableCell className="text-muted-foreground tabular-nums">
        {formatInvoiceDate(row.date)}
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <UserAvatar name={row.userName} imageUrl={row.userImageUrl} size="sm" />
          <span className="truncate text-sm">{row.userName}</span>
        </span>
      </TableCell>
      <TableCell>
        <TaskTitleButton title={row.taskTitle} note={row.note} onClick={() => onOpenTask(row.taskId)} />
      </TableCell>
      <TableCell>
        <span className="block truncate text-muted-foreground">{row.workCategoryName}</span>
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <BillingStatusCell row={row} status={status} />
      </TableCell>
      {/* stopPropagation only when the cell is interactive — on locked /
          read-only rows a click should still toggle row selection. */}
      <TableCell
          className="text-right tabular-nums"
        onClick={canEdit && !isLocked ? (e) => e.stopPropagation() : undefined}
      >
        <TimeEntryHoursCell entryId={row._id} durationMinutes={row.durationMinutes} editable={canEdit && !isLocked} />
      </TableCell>
      {showAmounts && (
        <TableCell
          className="text-right tabular-nums text-muted-foreground"
        >
          {row.isBillable && row.billableRate !== undefined ? formatCurrency(row.billableRate, currency) : "—"}
        </TableCell>
      )}
      {showAmounts && (
        <TableCell
          className="text-right tabular-nums"
        >
          {row.isBillable ? formatCurrency(amount, currency) : "—"}
        </TableCell>
      )}
      <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-0.5">
          {canEdit && (
            <RowActionsMenu
              row={row}
              status={status}
              isAdmin={isAdmin}
              projectId={projectId}
              onEdit={() => onEdit(row._id)}
              onOpenTask={() => onOpenTask(row.taskId)}
            />
          )}
        </div>
      </TableCell>
    </TableRow>
  )
}

function RowActionsMenu({
  row,
  status,
  isAdmin,
  projectId,
  onEdit,
  onOpenTask,
}: {
  row: ProjectTimeTableRow
  status: "open" | "draft" | "closed" | "non_billable"
  isAdmin: boolean
  projectId: Id<"projects">
  onEdit: () => void
  onOpenTask: () => void
}) {
  const updateEntry = useMutation(api.timeEntries.update)
  const removeEntry = useMutation(api.timeEntries.remove)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [reopenDialogOpen, setReopenDialogOpen] = useState(false)
  const toggleInFlightRef = useRef(false)
  const locked = status === "draft" || status === "closed"
  const billing = useQuery(api.billingViews.getProjectBillingPeriods, isAdmin && locked ? { projectId } : "skip")
  const lockedStart = row.closePeriodStart
  const closedPeriod = lockedStart ? billing?.periods.find((p) => p.start <= lockedStart && p.end >= lockedStart) : undefined

  async function runToggle(target: boolean): Promise<boolean> {
    try {
      await updateEntry({ id: row._id, isBillable: target })
      return true
    } catch (err) {
      toastError(err, "Couldn't update entry")
      return false
    }
  }

  async function handleToggleBillable() {
    if (status === "draft" || status === "closed" || toggleInFlightRef.current) {
      return
    }
    toggleInFlightRef.current = true
    const target = !row.isBillable
    const current = row.isBillable
    const ok = await runToggle(target)
    toggleInFlightRef.current = false
    if (!ok) return
    toast(`Marked ${target ? "billable" : "non-billable"}`, {
      id: `billable-toggle-${row._id}`,
      action: {
        label: "Undo",
        onClick: () => {
          void runToggle(current)
        },
      },
    })
  }

  async function handleDelete() {
    setIsDeleting(true)
    try {
      await removeEntry({ id: row._id })
      toast.success("Entry deleted")
      setConfirmOpen(false)
    } catch (err) {
      toastError(err, "Failed to delete entry")
    } finally {
      setIsDeleting(false)
    }
  }

  // Locked rows (Draft + Closed) get a slim "view-only" menu per parent
  // PRD § UI Changes → Time entry list. Edit/Delete would error at the
  // server's settlement guard anyway, so we hide them and surface the
  // useful action instead.
  //
  // Three locked-row shapes:
  //   - Draft (close with a draft invoice)   → `Open invoice INV-…`
  //   - Closed with an invoice               → `Open invoice INV-…`
  //   - Closed within budget (retainer)      → `View period` + admin Reopen
  if (status === "draft" || status === "closed") {
    const hasInvoiceLink = row.invoicePrefix && row.invoiceNumber != null && row.invoiceId
    const invoiceNumber =
      hasInvoiceLink && row.invoicePrefix && row.invoiceNumber != null
        ? formatInvoiceNumber(row.invoicePrefix, row.invoiceNumber)
        : null
    // The locked entry's period, from the project's billing read model:
    // its undo decides Reopen (and why it may be disabled, §5.4), and its
    // hours are what reopening unlocks (A12).
    const period = closedPeriod
    const reopen = period?.undo.find((u) => u.kind === "reopen_period")
    const from = `/projects/${projectId}?tab=time`

    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="quiet"
              size="icon-sm"
              aria-label="Row actions"
            >
              <MoreHorizontalIcon aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={onOpenTask}>
              <PanelRightOpenIcon aria-hidden />
              Open task
            </DropdownMenuItem>
            {invoiceNumber && row.invoiceId && (
              <DropdownMenuItem asChild>
                <Link href={invoiceHref(row.invoiceId, from)}>
                  <ArrowUpRightIcon aria-hidden />
                  Open invoice {invoiceNumber}
                </Link>
              </DropdownMenuItem>
            )}
            {row.closePeriodStart && (
              <DropdownMenuItem asChild>
                <Link href={`/projects/${projectId}?period=${row.closePeriodStart.slice(0, 7)}`}>
                  <CalendarIcon aria-hidden />
                  View period
                </Link>
              </DropdownMenuItem>
            )}
            {isAdmin && reopen ? (
              <DropdownMenuItem
                disabled={reopen.disabledReason !== undefined}
                title={reopen.disabledReason}
                onSelect={() => setReopenDialogOpen(true)}
              >
                <RotateCcwIcon aria-hidden />
                {reopen.disabledReason ?? "Reopen period"}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>

        {period && reopen && !reopen.disabledReason && (
          <ReopenPeriodDialog
            open={reopenDialogOpen}
            onOpenChange={setReopenDialogOpen}
            projectId={projectId}
            periodStart={period.start}
            periodLabel={period.label}
            workedMinutes={period.billableMinutes + period.nonBillableMinutes}
          />
        )}
      </>
    )
  }

  const toggleLabel = row.isBillable ? "Mark non-billable" : "Mark billable"
  const ToggleIcon = row.isBillable ? BanIcon : DollarSignIcon

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="quiet"
            size="icon-sm"
            aria-label="Row actions"
          >
            <MoreHorizontalIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        {/* Entry actions first (Edit is the menu's primary — this menu sits
            on a time entry), navigation after, destructive last. */}
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={onEdit}>
            <PencilIcon aria-hidden />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault()
              void handleToggleBillable()
            }}
          >
            <ToggleIcon aria-hidden />
            {toggleLabel}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onOpenTask}>
            <PanelRightOpenIcon aria-hidden />
            Open task
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={(e) => {
              e.preventDefault()
              setConfirmOpen(true)
            }}
          >
            <Trash2Icon aria-hidden />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the time entry. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={(e) => {
                e.preventDefault()
                void handleDelete()
              }}
            >
              {isDeleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/**
 * Status cell — one chip per row, derived from `entryStatus()`. The
 * financial reason (retainer-included vs invoiced) lives in the period
 * drill-down, never on the row. The
 * invoice's own state (Draft → Invoiced → Paid → Void) lives on the
 * Invoices tab and on day-group headers; for closed-by-invoice rows the
 * invoice number itself surfaces in the `⋯` menu's `Open invoice INV-…`
 * link. Wraps the chip in a tooltip when the row is locked so admins
 * can see WHEN/HOW it was settled without leaving the table.
 */
function BillingStatusCell({
  row,
  status,
}: {
  row: ProjectTimeTableRow
  status: "open" | "draft" | "closed" | "non_billable"
}) {
  const tooltip =
    status === "draft" || status === "closed"
      ? formatLockedTooltip({
          closeStatus: row.closeStatus,
          closeKind: row.closeKind,
          closePeriodStart: row.closePeriodStart,
          closePeriodEnd: row.closePeriodEnd,
          closedAt: row.closedAt,
          invoicePrefix: row.invoicePrefix,
          invoiceNumber: row.invoiceNumber,
        })
      : null

  const badge = <BillingStatusBadge state={status} />
  if (!tooltip) return badge
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-default">{badge}</span>
        </TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
