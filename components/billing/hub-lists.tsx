"use client"

import type { ReactNode } from "react"
import { useRouter } from "next/navigation"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { HUB_GROUPS, type HubGroup, type HubRow, type RetainerRow } from "@/convex/lib/billing/hub"
import { periodShortLabel } from "@/convex/lib/billing/labels"
import { invoiceDisplayStatus, periodUndoActions, type InvoiceDisplayStatus } from "@/convex/lib/billing/periodState"
import {
  CARD_ROW,
  LIST_FLAT,
  LIST_GROUPED_ICON,
  LIST_HEAD_ROW,
  LIST_TABLE,
  ProjectCells,
  UsedTime,
  lateLabel,
  listDate,
  useCollapsedGroups,
  type GroupStatus,
} from "@/components/billing/billing-table"
import {
  ActionButton,
  PeriodMenu,
  closeWorkspaceHref,
  invoiceHref,
  type ActionTarget,
  type PeriodActions,
} from "@/components/billing/period-actions"
import { InvoiceStateChip } from "@/components/billing/period-state-chip"
import { GroupHeaderTableRow, WIDE_COLUMN_CLASS } from "@/components/task-view/group-header"
import { StatusIcon } from "@/components/icons/status-icon"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatHoursShort, formatInvoiceNumber, formatMinor, formatShortDate } from "@/lib/format"
import { cn } from "@/lib/utils"

export type HubInvoice = FunctionReturnType<typeof api.invoices.listAllInvoices>[number]

/** A list row that opens a page on click; its name is a real link for the keyboard and new tabs. */
function LinkRow({ href, children }: { href: string; children: ReactNode }) {
  const router = useRouter()
  return (
    <TableRow
      className={cn("cursor-pointer", CARD_ROW)}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("a,button")) router.push(href)
      }}
    >
      {children}
    </TableRow>
  )
}

// ─── To do ───────────────────────────────────────────────────────────────────

const GROUP_COPY: Record<HubGroup, { label: string } & GroupStatus> = {
  past_due: { label: "Past due", icon: { kind: "pie", fill: 0.75 }, color: "red" },
  needs_rate: { label: "Missing rate", icon: { kind: "ring" }, color: "amber" },
  ready_to_invoice: { label: "Ready to invoice", icon: { kind: "ring" }, color: "blue" },
  ready_to_close: { label: "Nothing to invoice", icon: { kind: "dashedRing" }, color: "gray" },
  draft: { label: "Drafts", icon: { kind: "pie", fill: 0.5 }, color: "amber" },
}

export function ToDoList({
  rows,
  todayStr,
  actions,
  from,
}: {
  rows: HubRow[]
  todayStr: string
  actions: PeriodActions
  from: string
}) {
  const groups = useCollapsedGroups()
  return (
    <Table variant="list" className={cn(LIST_TABLE, LIST_GROUPED_ICON)}>
      <TableHeader>
        <TableRow className={LIST_HEAD_ROW}>
          <TableHead>Project</TableHead>
          <TableHead className={cn("w-[13%]", WIDE_COLUMN_CLASS)}>Client</TableHead>
          <TableHead className="w-[17%] @max-5xl:w-44">Type</TableHead>
          <TableHead className="w-[16%] @max-5xl:w-30">Period</TableHead>
          <TableHead className="w-[11%] @max-5xl:w-28 text-right">Used / retainer</TableHead>
          <TableHead className="w-[11%] text-right">Amount</TableHead>
          <TableHead className="w-32">
            <span className="sr-only">Action</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {HUB_GROUPS.map((group) => {
          const items = rows.filter((r) => r.group === group)
          if (items.length === 0) return null
          const { label, icon, color } = GROUP_COPY[group]
          const collapsed = groups.isCollapsed(group)
          return [
            <GroupHeaderTableRow
              key={group}
              label={label}
              count={items.length}
              icon={<StatusIcon icon={icon} color={color} />}
              collapsed={collapsed}
              onToggle={() => groups.toggle(group)}
              colSpan={6}
              wideColumn
            />,
            ...(collapsed
              ? []
              : items.map((row) => <ToDoRow key={row.key} row={row} todayStr={todayStr} actions={actions} from={from} />)),
          ]
        })}
      </TableBody>
    </Table>
  )
}

function ToDoRow({ row, todayStr, actions, from }: { row: HubRow; todayStr: string; actions: PeriodActions; from: string }) {
  const { invoice, period } = row
  const href = invoice ? invoiceHref(invoice.id, from) : closeWorkspaceHref(row.projectId, period!.key)
  const target: ActionTarget = { projectId: row.projectId, projectName: row.projectName, currency: row.currency, period, invoice }
  const used = row.usedMinutes !== null ? <UsedTime used={row.usedMinutes} included={row.includedMinutes} /> : null
  const note =
    row.group === "past_due" && invoice?.dueDate ? (
      <span className="text-destructive">{lateLabel(invoice.dueDate, todayStr)}</span>
    ) : row.waitingCount > 0 ? (
      <span className="text-muted-foreground">
        +{row.waitingCount} {row.waitingCount === 1 ? "period" : "periods"}
      </span>
    ) : null
  return (
    <LinkRow href={href}>
      <ProjectCells href={href} name={row.projectName} client={row.clientName} />
      <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-2">
        {row.typeLabel}
      </TableCell>
      <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-3">
        {period?.label}
        {used ? <span className="@3xl:hidden"> · {used}</span> : null}
        {note ? (
          <span className={cn(period && "ml-2 @3xl:@max-5xl:ml-0 @3xl:@max-5xl:block")}>{note}</span>
        ) : null}
      </TableCell>
      <TableCell className="text-right @max-3xl:hidden">{used}</TableCell>
      <TableCell className="text-right text-foreground tabular-nums @max-3xl:col-start-2 @max-3xl:row-start-1 @max-3xl:self-start">
        {row.amountMinor === null ? (
          <span className="text-warning">No rate</span>
        ) : (
          formatMinor(row.amountMinor, row.currency)
        )}
      </TableCell>
      <TableCell className="text-right @max-3xl:col-start-2 @max-3xl:row-span-2 @max-3xl:row-start-2">
        <ActionButton action={row.action} target={target} actions={actions} from={from} size="xs" className="w-24" />
      </TableCell>
    </LinkRow>
  )
}

// ─── Invoices ────────────────────────────────────────────────────────────────

export function displayStatusOf(inv: HubInvoice, todayStr: string): InvoiceDisplayStatus {
  return invoiceDisplayStatus(inv.status, inv.dueDate, todayStr)
}

export function InvoiceList({
  invoices,
  todayStr,
  actions,
  from,
}: {
  invoices: HubInvoice[]
  todayStr: string
  actions: PeriodActions
  from: string
}) {
  return (
    <Table variant="list" className={cn(LIST_TABLE, LIST_FLAT)}>
      <TableHeader>
        <TableRow className={LIST_HEAD_ROW}>
          <TableHead>Project</TableHead>
          <TableHead className={cn("w-[13%]", WIDE_COLUMN_CLASS)}>Client</TableHead>
          <TableHead className="w-[10%]">Invoice</TableHead>
          <TableHead className="w-[13%] @max-5xl:w-30">Period</TableHead>
          <TableHead className="w-[10%]">Issued</TableHead>
          <TableHead className="w-[10%]">Due</TableHead>
          <TableHead className="w-[11%] @max-5xl:w-26">Status</TableHead>
          <TableHead className="w-[11%] text-right">Amount</TableHead>
          <TableHead className="w-16">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {invoices.map((inv) => {
          const status = displayStatusOf(inv, todayStr)
          const number = inv.number != null ? formatInvoiceNumber(inv.prefix, inv.number) : null
          const issued = inv.status !== "draft"
          const period = inv.period
            ? { key: inv.period.start.slice(0, 7), label: periodShortLabel(inv.period.start, inv.period.end) }
            : null
          const target: ActionTarget = {
            projectId: inv.projectId,
            projectName: inv.projectName,
            currency: inv.currency,
            period,
            invoice: { id: inv._id, number, totalMinor: inv.totalMinor },
          }
          const href = invoiceHref(inv._id, from)
          return (
            <LinkRow key={inv._id} href={href}>
              <ProjectCells href={href} name={inv.projectName} client={inv.clientName} />
              <TableCell className="tabular-nums @max-3xl:col-start-1 @max-3xl:row-start-2">
                {number ?? <span className="@3xl:hidden">Not numbered</span>}
                {period ? <span className="@3xl:hidden"> · {period.label}</span> : null}
              </TableCell>
              <TableCell className="@max-3xl:hidden">{period?.label}</TableCell>
              <TableCell className="tabular-nums @max-3xl:hidden">{issued ? listDate(inv.issueDate, todayStr) : null}</TableCell>
              <TableCell className={cn("tabular-nums @max-3xl:hidden", status === "past_due" && "text-destructive")}>
                {issued && inv.dueDate ? listDate(inv.dueDate, todayStr) : null}
              </TableCell>
              <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-3">
                <InvoiceStateChip status={status} />
              </TableCell>
              <TableCell
                className={cn(
                  "text-right text-foreground tabular-nums @max-3xl:col-start-2 @max-3xl:row-start-1 @max-3xl:self-start",
                  status === "void" && "text-muted-foreground",
                )}
              >
                {formatMinor(inv.totalMinor, inv.currency)}
              </TableCell>
              <TableCell className="text-right @max-3xl:col-start-2 @max-3xl:row-span-2 @max-3xl:row-start-2">
                <PeriodMenu
                  label={`${number ?? "Draft"} actions`}
                  onMarkPaid={inv.status === "invoiced" ? () => actions.open("mark_paid", target) : undefined}
                  undoItems={status === "void" ? [] : periodUndoActions(status, { draftNumbered: number !== null })}
                  onUndo={(item) => actions.undo(target, item)}
                />
              </TableCell>
            </LinkRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

// ─── Retainers ───────────────────────────────────────────────────────────────

/** Where every retainer stands in the period running now, least time left first. */
export function RetainerList({ rows }: { rows: RetainerRow[] }) {
  return (
    <Table variant="list" className={cn(LIST_TABLE, LIST_FLAT)}>
      <TableHeader>
        <TableRow className={LIST_HEAD_ROW}>
          <TableHead>Project</TableHead>
          <TableHead className={cn("w-[13%]", WIDE_COLUMN_CLASS)}>Client</TableHead>
          <TableHead className="w-[17%] @max-5xl:w-44">Type</TableHead>
          <TableHead className="w-[17%] @max-5xl:w-40">Current period</TableHead>
          <TableHead className="w-[9%]">Ends</TableHead>
          <TableHead className="w-[12%] @max-5xl:w-28 text-right">Used / retainer</TableHead>
          <TableHead className="w-[12%] text-right">Remaining</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const href = `/projects/${row.projectId}`
          const left = row.includedMinutes - row.usedMinutes
          const used = <UsedTime used={row.usedMinutes} included={row.includedMinutes} />
          return (
            <LinkRow key={row.projectId} href={href}>
              <ProjectCells href={href} name={row.projectName} client={row.clientName} />
              <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-2">
                {row.typeLabel}
              </TableCell>
              <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-3">
                {row.periodLabel}
                <span className="@3xl:hidden"> · {used}</span>
              </TableCell>
              <TableCell className="tabular-nums @max-3xl:hidden">{formatShortDate(row.periodEnd)}</TableCell>
              <TableCell className="text-right @max-3xl:hidden">{used}</TableCell>
              <TableCell
                className={cn(
                  "text-right text-foreground tabular-nums @max-3xl:col-start-2 @max-3xl:row-start-1 @max-3xl:self-start",
                  left < 0 && "text-destructive",
                )}
              >
                {left < 0 ? `${formatHoursShort(-left)} over` : `${formatHoursShort(left)} left`}
              </TableCell>
            </LinkRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
