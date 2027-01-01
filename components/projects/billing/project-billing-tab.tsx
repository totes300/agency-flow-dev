"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { Id } from "@/convex/_generated/dataModel"
import type { PeriodInvoice, PeriodRow, ProjectBillingPeriods } from "@/convex/lib/billing/projectPeriods"
import { periodPrimaryAction, periodUndoActions } from "@/convex/lib/billing/periodState"
import {
  CARD_ROW,
  LIST_FLAT,
  LIST_GROUPED,
  LIST_HEAD_ROW,
  LIST_TABLE,
  MoneyFigures,
  UsedTime,
  listDate,
  useCollapsedGroups,
  type GroupStatus,
} from "@/components/billing/billing-table"
import {
  ActionButton,
  PeriodMenu,
  closeWorkspaceHref,
  invoiceHref,
  usePeriodActions,
  type ActionTarget,
  type PeriodActions,
} from "@/components/billing/period-actions"
import { InvoiceStateChip } from "@/components/billing/period-state-chip"
import { PeriodStatus, needsPerson, nextToReview, openPeriods } from "@/components/projects/billing/period-status"
import { PeriodDetailSheet } from "@/components/projects/period-detail-sheet"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { GroupHeaderTableRow } from "@/components/task-view/group-header"
import { StatusIcon } from "@/components/icons/status-icon"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMinor } from "@/lib/format"
import { useCreateFixedInvoice } from "@/lib/hooks/use-create-fixed-invoice"
import { cn } from "@/lib/utils"

/**
 * The project's Billing tab: every period in one table, grouped by what it
 * needs. Only the next period to review has the filled button. A fixed fee
 * lists its invoices instead.
 */
export function ProjectBillingTab({
  projectId,
  projectName,
  model,
  onSelectPeriod,
}: {
  projectId: Id<"projects">
  projectName: string
  model: ProjectBillingPeriods | undefined | null
  onSelectPeriod: (key: string) => void
}) {
  const from = `/projects/${projectId}?tab=billing`
  const actions = usePeriodActions()
  const [entriesFor, setEntriesFor] = useState<PeriodRow | null>(null)

  if (model === undefined) return <BillingTabSkeleton />
  if (model === null) return null

  const { totals, currency } = model
  const money = (minor: number) => (minor > 0 ? [{ currency, minor }] : [])

  return (
    <div className="@container flex min-w-0 flex-1 flex-col pb-16">
      <MoneyFigures
        totals={{
          unbilled: money(totals.unbilledMinor),
          readyNow: money(totals.readyNowMinor),
          missingRateCount: totals.missingRateCount,
          drafts: money(totals.draftMinor),
          draftCount: totals.draftCount,
          unpaid: money(totals.unpaidMinor),
          unpaidCount: totals.unpaidCount,
          pastDueCount: totals.pastDueCount,
        }}
        retainerFees={model.billingType === "retainer"}
      />
      {model.billingType === "fixed" ? (
        <FixedInvoices projectId={projectId} projectName={projectName} model={model} from={from} actions={actions} />
      ) : model.periods.length === 0 ? (
        <EmptyState
          className="py-10"
          art="calendar"
          size="sm"
          title="No billing periods yet"
          description={
            model.billingType === "retainer"
              ? "Set the retainer's start date in Settings."
              : "Months with billable time show up here."
          }
        />
      ) : (
        <PeriodTable
          projectId={projectId}
          projectName={projectName}
          model={model}
          from={from}
          actions={actions}
          onSelectPeriod={onSelectPeriod}
          onViewEntries={setEntriesFor}
        />
      )}
      {entriesFor ? (
        <PeriodDetailSheet
          open
          onOpenChange={(open) => !open && setEntriesFor(null)}
          projectId={projectId}
          periodStart={entriesFor.start}
          periodEnd={entriesFor.end}
          periodLabel={entriesFor.label}
          currency={currency}
        />
      ) : null}
      {actions.dialogs}
    </div>
  )
}

/** Opens `href`-less rows by callback; a click on a link or button inside keeps its own meaning. */
function openRow(run: () => void) {
  return (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest("a,button")) run()
  }
}

function PeriodTable({
  projectId,
  projectName,
  model,
  from,
  actions,
  onSelectPeriod,
  onViewEntries,
}: {
  projectId: Id<"projects">
  projectName: string
  model: ProjectBillingPeriods
  from: string
  actions: PeriodActions
  onSelectPeriod: (key: string) => void
  onViewEntries: (row: PeriodRow) => void
}) {
  const router = useRouter()
  const { periods, currency, timezoneToday: todayStr } = model
  const retainer = model.billingType === "retainer"
  const next = nextToReview(periods)?.row
  const open = openPeriods(periods)
  const folded = useCollapsedGroups()
  const groups: ({ label: string; rows: PeriodRow[] } & GroupStatus)[] = [
    { label: "To review", icon: { kind: "ring" }, color: "blue", rows: open.filter((p) => needsPerson(p) || p === next) },
    { label: "Nothing to invoice", icon: { kind: "dashedRing" }, color: "gray", rows: open.filter((p) => !needsPerson(p) && p !== next).reverse() },
    { label: "In progress", icon: { kind: "pie", fill: 0.5 }, color: "green", rows: periods.filter((p) => p.state === "in_progress") },
    { label: "Closed", icon: { kind: "check" }, color: "gray", rows: periods.filter((p) => p.closeId !== null) },
  ]

  function periodRow(row: PeriodRow) {
    const first = row === next
    const target: ActionTarget = { projectId, projectName, currency, period: row, invoice: row.invoice }
    const show = () =>
      row.invoice
        ? router.push(invoiceHref(row.invoice.id, from))
        : first
          ? router.push(closeWorkspaceHref(projectId, row.key))
          : onSelectPeriod(row.key)
    const action = row.action && (first || row.invoice || row.state === "needs_rate") ? row.action : null
    return (
      <TableRow key={row.key} className={cn("cursor-pointer", CARD_ROW)} onClick={openRow(show)}>
        <TableCell>
          <Button type="button" variant="link-quiet" size="inline" onClick={show}>
            {row.label}
          </Button>
        </TableCell>
        <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-3">
          <PeriodStatus row={row} periods={periods} todayStr={todayStr} />
        </TableCell>
        <TableCell className="text-right @max-3xl:col-start-1 @max-3xl:row-start-2 @max-3xl:text-left">
          <UsedTime used={row.usageMinutes} included={row.includedMinutes} />
        </TableCell>
        <TableCell className="text-right text-foreground tabular-nums @max-3xl:col-start-2 @max-3xl:row-start-1">
          {row.missingRate ? (
            <span className="text-warning">No rate</span>
          ) : row.amountMinor > 0 ? (
            formatMinor(row.amountMinor, currency)
          ) : null}
        </TableCell>
        <TableCell className="@max-3xl:col-start-2 @max-3xl:row-span-2 @max-3xl:row-start-2">
          <span className="flex items-center justify-end gap-1">
            {action ? (
              <ActionButton
                action={action}
                target={target}
                actions={actions}
                from={from}
                variant={first ? "default" : "outline"}
                size="xs"
                className="w-24"
              />
            ) : null}
            <PeriodMenu
              label={`${row.label} actions`}
              worksheet={{ projectId, row }}
              onViewEntries={() => onViewEntries(row)}
              undoItems={row.undo}
              onUndo={(item) => actions.undo(target, item)}
            />
          </span>
        </TableCell>
      </TableRow>
    )
  }

  return (
    <Table variant="list" className={cn(LIST_TABLE, LIST_GROUPED)}>
      <TableHeader>
        <TableRow className={LIST_HEAD_ROW}>
          <TableHead className="w-[26%]">Period</TableHead>
          <TableHead className="w-[23%]">Status</TableHead>
          <TableHead className="w-[17%] text-right">{retainer ? "Used / retainer" : "Used"}</TableHead>
          <TableHead className="w-[14%] text-right">{retainer ? "Overage" : "Amount"}</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map(({ rows, label, icon, color }) => {
          if (rows.length === 0) return null
          const collapsed = folded.isCollapsed(label)
          return [
            <GroupHeaderTableRow
              key={label}
              label={label}
              count={rows.length}
              icon={<StatusIcon icon={icon} color={color} />}
              collapsed={collapsed}
              onToggle={() => folded.toggle(label)}
              colSpan={5}
            />,
            ...(collapsed ? [] : rows.map(periodRow)),
          ]
        })}
      </TableBody>
    </Table>
  )
}

/** Fixed fee: how much of it is invoiced, and the invoices. */
function FixedInvoices({
  projectId,
  projectName,
  model,
  from,
  actions,
}: {
  projectId: Id<"projects">
  projectName: string
  model: ProjectBillingPeriods
  from: string
  actions: PeriodActions
}) {
  const router = useRouter()
  const { create, creating } = useCreateFixedInvoice(projectId, from)
  const { fixed, currency, timezoneToday: todayStr } = model
  const canCreate = fixed !== null && !fixed.draft && fixed.remainingMinor > 0
  const createButton = canCreate ? (
    <Button size="sm" onClick={() => void create()} disabled={creating}>
      Create invoice
    </Button>
  ) : null

  if (model.invoices.length === 0) {
    return (
      <EmptyState
        className="py-10"
        art="invoice"
        size="sm"
        title="No invoices yet"
        description={fixed ? `${formatMinor(fixed.remainingMinor, currency)} of the fee is left to invoice.` : undefined}
        action={createButton}
      />
    )
  }

  function invoiceRow(inv: PeriodInvoice) {
    const action = inv.status === "void" ? null : periodPrimaryAction(inv.status, { isCommittable: false })
    const target: ActionTarget = { projectId, projectName, currency, period: null, invoice: inv }
    const show = () => router.push(invoiceHref(inv.id, from))
    const issued = inv.status !== "draft"
    return (
      <TableRow key={inv.id} className={cn("cursor-pointer", CARD_ROW)} onClick={openRow(show)}>
        <TableCell>
          <Button type="button" variant="link-quiet" size="inline" onClick={show}>
            {inv.number ?? "Draft"}
          </Button>
        </TableCell>
        <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-2">
          <InvoiceStateChip status={inv.status} />
        </TableCell>
        <TableCell className="tabular-nums @max-3xl:hidden">{issued ? listDate(inv.issueDate, todayStr) : null}</TableCell>
        <TableCell className={cn("tabular-nums @max-3xl:hidden", inv.status === "past_due" && "text-destructive")}>
          {issued && inv.dueDate ? listDate(inv.dueDate, todayStr) : null}
        </TableCell>
        <TableCell
          className={cn(
            "text-right text-foreground tabular-nums @max-3xl:col-start-2 @max-3xl:row-start-1",
            inv.status === "void" && "text-muted-foreground",
          )}
        >
          {formatMinor(inv.totalMinor, currency)}
        </TableCell>
        <TableCell className="@max-3xl:col-start-2 @max-3xl:row-start-2">
          <span className="flex items-center justify-end gap-1">
            {action ? <ActionButton action={action} target={target} actions={actions} from={from} size="xs" className="w-24" /> : null}
            <PeriodMenu
              label={`${inv.number ?? "Draft"} actions`}
              undoItems={inv.status === "void" ? [] : periodUndoActions(inv.status, { draftNumbered: inv.number !== null })}
              onUndo={(item) => actions.undo(target, item)}
            />
          </span>
        </TableCell>
      </TableRow>
    )
  }

  return (
    <>
      {fixed ? (
        <div className="flex items-center justify-between gap-4 px-4 py-2 text-ui md:px-6">
          <p className="text-muted-foreground tabular-nums">
            {formatMinor(fixed.invoicedMinor, currency)} of {formatMinor(fixed.priceMinor, currency)} invoiced
          </p>
          {createButton}
        </div>
      ) : null}
      <Table variant="list" className={cn(LIST_TABLE, LIST_FLAT)}>
        <TableHeader>
          <TableRow className={LIST_HEAD_ROW}>
            <TableHead className="w-[17%]">Invoice</TableHead>
            <TableHead className="w-[16%]">Status</TableHead>
            <TableHead className="w-[13%]">Issued</TableHead>
            <TableHead className="w-[13%]">Due</TableHead>
            <TableHead className="w-[17%] text-right">Amount</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{model.invoices.map(invoiceRow)}</TableBody>
      </Table>
    </>
  )
}

function BillingTabSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading billing" className="flex flex-col gap-3 px-4 pt-5 md:px-6">
      <Skeleton className="h-14 w-72" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  )
}
