"use client"

import { formatCurrency, formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

export type RetainerUsageRow = {
  label: string
  availableMinutes: number
  usedMinutes: number
  balanceMinutes: number
}

export type RetainerUsageTotal = {
  availableMinutes: number
  usedMinutes: number
  balanceMinutes: number
  amountDue?: number
}

/**
 * Shared retainer usage table for invoice and monthly report documents.
 * Currency, totalLabel, balanceLabel, and subtitle are passed in — this
 * component owns nothing about copy or money formatting other than rendering.
 */
export function RetainerUsageTable({
  title = "Retainer usage",
  subtitle,
  rows,
  total,
  totalLabel,
  balanceLabel = "Balance",
  currency,
  showPayment = true,
}: {
  title?: string
  subtitle?: string
  rows: RetainerUsageRow[]
  total: RetainerUsageTotal
  totalLabel: string
  balanceLabel?: string
  currency: string
  showPayment?: boolean
}) {
  const isOverBudget = total.balanceMinutes < 0
  const amountDue = total.amountDue ?? 0

  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-ui font-medium">{title}</h2>
        {subtitle ? (
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        ) : null}
      </div>

      <Table className="w-full text-ui">
        <TableHeader className="border-b text-xs text-muted-foreground">
          <TableRow>
            <TableHead className="py-2 pr-3 text-left font-normal">Month</TableHead>
            <TableHead className="px-3 py-2 text-right font-normal">Available</TableHead>
            <TableHead className="px-3 py-2 text-right font-normal">Used</TableHead>
            <TableHead className="py-2 pl-3 text-right font-normal">{balanceLabel}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow
              key={row.label}
              className={cn(index < rows.length - 1 && "border-b")}
            >
              <TableCell className="py-2 pr-3">{row.label}</TableCell>
              <TableCell className="px-3 py-2 text-right tabular-nums">
                {formatHoursShort(row.availableMinutes).replace("-", "−")}
              </TableCell>
              <TableCell className="px-3 py-2 text-right tabular-nums">
                {formatHoursShort(row.usedMinutes)}
              </TableCell>
              <TableCell
                className={cn(
                  "py-2 pl-3 text-right tabular-nums",
                  row.balanceMinutes < 0 && "text-destructive",
                )}
              >
                {formatSignedMinutes(row.balanceMinutes)}
              </TableCell>
            </TableRow>
          ))}

          <TableRow className="border-t font-medium">
            <TableCell className="py-2 pr-3">
              {totalLabel}
            </TableCell>
            <TableCell className="px-3 py-2 text-right tabular-nums">
              {formatHoursShort(total.availableMinutes)}
            </TableCell>
            <TableCell className="px-3 py-2 text-right tabular-nums">
              {formatHoursShort(total.usedMinutes)}
            </TableCell>
            <TableCell
              className={cn(
                "py-2 pl-3 text-right tabular-nums",
                isOverBudget && "text-destructive",
              )}
            >
              {isOverBudget
                ? showPayment
                  ? `${formatHoursShort(Math.abs(total.balanceMinutes))} over · ${formatCurrency(amountDue, currency)} to pay`
                  : `${formatHoursShort(Math.abs(total.balanceMinutes))} over`
                : showPayment
                  ? `${formatHoursShort(total.balanceMinutes)} left · ${formatCurrency(0, currency)} to pay`
                  : `${formatHoursShort(total.balanceMinutes)} left`}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </section>
  )
}

function formatSignedMinutes(minutes: number): string {
  if (minutes === 0) return formatHoursShort(0)
  return `${minutes > 0 ? "+" : "−"}${formatHoursShort(Math.abs(minutes))}`
}
