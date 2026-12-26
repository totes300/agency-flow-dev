import type { PeriodRow } from "@/convex/lib/billing/projectPeriods"
import { PeriodStateChip } from "@/components/billing/period-state-chip"
import { listDate } from "@/components/billing/billing-table"
import { formatDateToYMD } from "@/lib/format"

/** Ended periods that are not closed yet, oldest first. */
export function openPeriods(periods: readonly PeriodRow[]): PeriodRow[] {
  return periods.filter((p) => p.closeId === null && p.state !== "in_progress").reverse()
}

/** Whether an open period waits for a person; the rest close by themselves. */
export const needsPerson = (row: PeriodRow) => row.autoClosesOn === null

/**
 * The period a person reviews next, and how many more need one after it.
 * Null when nothing does — the same rule as the hub's To do list.
 */
export function nextToReview(periods: readonly PeriodRow[]): { row: PeriodRow; waiting: number } | null {
  const open = openPeriods(periods)
  if (!open.some(needsPerson)) return null
  return { row: open[0], waiting: open.slice(1).filter(needsPerson).length }
}

/** Where a period stands: a chip when it matters now, quiet words when it only waits or is done. */
export function PeriodStatus({ row, periods, todayStr }: { row: PeriodRow; periods: readonly PeriodRow[]; todayStr: string }) {
  const quiet = (text: string) => <span className="text-muted-foreground">{text}</span>
  if (row.invoice) return <PeriodStateChip state={row.state} />
  if (row.closedAt !== null) {
    return quiet(`${row.closedAutomatically ? "Auto-closed" : "Closed"} ${listDate(formatDateToYMD(new Date(row.closedAt)), todayStr)}`)
  }
  if (row.state === "in_progress") return quiet(`Until ${listDate(row.end, todayStr)}`)
  const before = openPeriods(periods).filter((p) => p.start < row.start && needsPerson(p)).at(-1)
  if (row.autoClosesOn !== null) {
    return quiet(before ? `Closes after ${before.label}` : `Closes ${listDate(row.autoClosesOn > todayStr ? row.autoClosesOn : todayStr, todayStr)}`)
  }
  if (before && row.state !== "needs_rate") return quiet(`After ${before.label}`)
  return <PeriodStateChip state={row.state} />
}
