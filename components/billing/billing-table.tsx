"use client"

import { useState, type ComponentProps, type ReactNode } from "react"
import Link from "next/link"
import { FolderIcon } from "lucide-react"
import type { StatusColorName } from "@/convex/lib/constants"
import type { StatusIcon } from "@/components/icons/status-icon"
import { WIDE_COLUMN_CLASS } from "@/components/task-view/group-header"
import { TableCell } from "@/components/ui/table"
import { daysBetweenYMD, formatHoursShort, formatInvoiceDate, formatMinor, formatShortDate } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * The shared pieces of the billing lists (hub and project Billing tab). Lists
 * are real tables in a wide container and become stacked cards in a narrow
 * one: a `CARD_ROW` row turns into a grid and its cells name their area.
 * Sizes, surfaces and group headers are the task list's (`Table variant="list"`).
 */

export const LIST_TABLE = "table-fixed text-ui @max-3xl:block @max-3xl:[&>tbody]:block @max-3xl:[&>thead]:hidden"
/** Where the first column starts: like Projects and Clients in a flat list, under the group's name in a grouped one. */
export const LIST_FLAT = "[&_th:first-child]:pl-4 [&_td:first-child]:pl-4"
export const LIST_GROUPED = "[&_th:first-child]:pl-15 [&_tr:not([data-group])>td:first-child]:pl-15"
/** Grouped, with a project icon: the icon stands under the group's icon, the name under the group's name. */
export const LIST_GROUPED_ICON = "[&_th:first-child]:pl-15 [&_tr:not([data-group])>td:first-child]:pl-9.5"
export const LIST_HEAD_ROW = "[&>th]:px-3 [&>th:last-child]:pr-2"
export const CARD_ROW =
  "h-11 text-muted-foreground [&>td]:truncate [&>td]:px-3 [&>td]:py-1 [&>td:last-child]:pr-2 " +
  "@max-3xl:grid @max-3xl:h-auto @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-x-3 @max-3xl:gap-y-0.5 @max-3xl:px-4 @max-3xl:py-3 @max-3xl:[&>td]:p-0! " +
  // A card is one surface: the fill moves from the cells to the row.
  "@max-3xl:rounded-lg @max-3xl:hover:bg-muted-subtle! @max-3xl:[&>td]:bg-transparent!"

/** A group's icon: the task list's status icon, so a billing step reads like a status. */
export type GroupStatus = { icon: ComponentProps<typeof StatusIcon>["icon"]; color: StatusColorName }

/** Which groups of a list are folded. */
export function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  return {
    isCollapsed: (key: string) => collapsed.has(key),
    toggle: (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev)
        if (!next.delete(key)) next.add(key)
        return next
      }),
  }
}

/**
 * The first two cells of a row: the project (the row's link) and its client.
 * The Client column shows only when the list is wide; narrower, the client
 * stands under the project's name.
 */
export function ProjectCells({ href, name, client }: { href: string; name: string; client: string }) {
  return (
    <>
      <TableCell>
        <div className="flex min-w-0 items-center gap-2">
          <FolderIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground @max-3xl:hidden" />
          <div className="min-w-0">
            <Link
              href={href}
              className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline"
              title={name}
            >
              {name}
            </Link>
            <span className="block truncate text-muted-foreground @5xl:hidden">{client}</span>
          </div>
        </div>
      </TableCell>
      <TableCell className={WIDE_COLUMN_CLASS} title={client}>
        {client}
      </TableCell>
    </>
  )
}

/** "14h / 10h": time used, then the retainer it comes out of. Without a retainer, just the time. */
export function UsedTime({ used, included }: { used: number; included: number | null }) {
  return (
    <span className="tabular-nums">
      <span className={cn(used === 0 && "text-muted-foreground")}>{formatHoursShort(used)}</span>
      {included !== null ? <span className="text-muted-foreground"> / {formatHoursShort(included)}</span> : null}
    </span>
  )
}

/** "30 days late". */
export function lateLabel(dueDate: string, todayStr: string): string {
  const days = Math.max(1, daysBetweenYMD(dueDate, todayStr))
  return `${days} ${days === 1 ? "day" : "days"} late`
}

/** "Dec 31", with the year when it is not this one. */
export function listDate(ymd: string, todayStr: string): string {
  return ymd.slice(0, 4) === todayStr.slice(0, 4) ? formatShortDate(ymd) : formatInvoiceDate(ymd)
}

// ─── Figures ─────────────────────────────────────────────────────────────────

export type Money = { currency: string; minor: number }

export function moneyList(list: readonly Money[]): string[] {
  return list.map((m) => formatMinor(m.minor, m.currency))
}

/** A row of headline numbers. Renders nothing without figures. */
export function Figures({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-x-4 gap-y-4 px-4 pt-4 pb-5 md:px-6 @3xl:flex @3xl:gap-0",
        "@3xl:[&>div]:min-w-52 @3xl:[&>div]:pr-6 @3xl:[&>div+div]:border-l @3xl:[&>div+div]:border-border-subtle @3xl:[&>div+div]:pl-5",
        className,
      )}
    >
      {children}
    </dl>
  )
}

export function Figure({
  label,
  value,
  notes = [],
}: {
  label: string
  /** One line per currency: different currencies are never added together. */
  value: ReactNode | string[]
  notes?: (ReactNode | null | false)[]
}) {
  return (
    <div className="min-w-0">
      <dt className="text-ui text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-xl leading-7.5 font-semibold tracking-tight tabular-nums">
        {Array.isArray(value) ? value.map((v) => <div key={String(v)}>{v}</div>) : value}
      </dd>
      {notes.filter(Boolean).map((note, i) => (
        <dd key={i} className="text-xs leading-4.5 text-muted-foreground">
          {note}
        </dd>
      ))}
    </div>
  )
}

/** Unbilled · Drafts · Unpaid invoices — the same three numbers on the hub and on a project. */
export function MoneyFigures({
  totals,
  retainerFees,
}: {
  totals: {
    unbilled: Money[]
    readyNow: Money[]
    missingRateCount: number
    drafts: Money[]
    draftCount: number
    unpaid: Money[]
    unpaidCount: number
    pastDueCount: number
  }
  /** Retainers are involved: their monthly fee is billed separately and never in these numbers. */
  retainerFees: boolean
}) {
  const { unbilled, readyNow, missingRateCount: missing, drafts, draftCount, unpaid, unpaidCount, pastDueCount } = totals
  if (unbilled.length === 0 && missing === 0 && draftCount === 0 && unpaidCount === 0) return null
  return (
    <Figures>
      {unbilled.length > 0 || missing > 0 ? (
        <Figure
          label="Unbilled"
          value={unbilled.length > 0 ? moneyList(unbilled) : "—"}
          notes={[
            readyNow.length > 0 && `${moneyList(readyNow).join(" and ")} ready now`,
            missing > 0 && `${missing} ${missing === 1 ? "period" : "periods"} without a rate not included`,
            retainerFees && "Retainer fees not included",
          ]}
        />
      ) : null}
      {draftCount > 0 ? <Figure label="Drafts" value={moneyList(drafts)} notes={[`${draftCount} to issue`]} /> : null}
      {unpaidCount > 0 ? (
        <Figure
          label="Unpaid invoices"
          value={moneyList(unpaid)}
          notes={[pastDueCount > 0 ? <span key="late" className="text-destructive">{pastDueCount} past due</span> : "None past due"]}
        />
      ) : null}
    </Figures>
  )
}
