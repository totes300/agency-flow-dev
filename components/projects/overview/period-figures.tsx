"use client"

import { useState } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ProjectBillingPeriods } from "@/convex/lib/billing/projectPeriods"
import type { Profitability } from "@/convex/lib/projectSummary"
import { Figure, Figures } from "@/components/billing/billing-table"
import { BudgetEstimatesModal } from "@/components/projects/budget-estimates-modal"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrencyPrecise, formatHoursShort, formatMinor } from "@/lib/format"

const FOUR = "px-0 md:px-0 @3xl:grid @3xl:grid-cols-4 @3xl:[&>div]:min-w-0"

/** The selected period in four numbers: time, what it bills, revenue, profit. Fixed fee: the project to date. */
export function PeriodFigures({
  projectId,
  periodKey,
  model,
}: {
  projectId: Id<"projects">
  /** "YYYY-MM"; ignored for a fixed fee. */
  periodKey: string
  model: ProjectBillingPeriods
}) {
  const { isAuthenticated } = useConvexAuth()
  const [estimatesOpen, setEstimatesOpen] = useState(false)
  const summary = useQuery(api.projects.getSummary, isAuthenticated ? { projectId, period: periodKey } : "skip")
  if (summary === null) return null
  if (summary === undefined) {
    return (
      <div aria-busy="true" className="flex gap-10 pt-4 pb-5">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-17 flex-1" />
        ))}
      </div>
    )
  }

  const nonBillable = summary.billingType === "fixed" ? 0 : summary.timeBreakdown.nonBillableMinutes
  const alsoNonBillable = nonBillable > 0 && `${formatHoursShort(nonBillable)} non-billable`

  switch (summary.billingType) {
    case "retainer": {
      const row = model.periods.find((p) => p.key === periodKey)
      const over = row?.overageMinutes ?? 0
      return (
        <Figures className={FOUR}>
          <Figure
            label="Used"
            value={formatHoursShort(row?.usageMinutes ?? summary.timeBreakdown.billableMinutes)}
            notes={[`of ${formatHoursShort(row?.includedMinutes ?? summary.timeBreakdown.cycleBudgetMinutes)} retainer`, alsoNonBillable]}
          />
          <Figure
            label="Overage"
            value={row?.missingRate ? "No rate" : formatMinor(row?.amountMinor ?? 0, model.currency)}
            notes={[over > 0 ? `${formatHoursShort(over)} over` : "Within budget"]}
          />
          <RevenueFigures
            profitability={summary.profitability}
            logged={summary.timeBreakdown.totalMinutes > 0}
            note={over > 0 ? "Fee and overage" : "Retainer fee"}
          />
        </Figures>
      )
    }
    case "t_and_m": {
      const billing = summary.billingStatus
      return (
        <Figures className={FOUR}>
          <Figure label="Billable time" value={formatHoursShort(summary.timeBreakdown.billableMinutes)} notes={[alsoNonBillable]} />
          <Figure
            label="Unbilled"
            value={formatCurrencyPrecise(billing?.unbilledAmount ?? 0, summary.currency)}
            notes={[(billing?.billedAmount ?? 0) > 0 && `${formatCurrencyPrecise(billing!.billedAmount, summary.currency)} billed`]}
          />
          <RevenueFigures profitability={summary.profitability} logged={summary.timeBreakdown.totalMinutes > 0} note="Time × rate" />
        </Figures>
      )
    }
    case "fixed": {
      const { fixed, currency } = model
      const estimate = summary.timeBreakdown.estimatedBudgetMinutes ?? 0
      const rate = summary.profitability?.effectiveHourlyRate
      return (
        <>
          <Figures className={FOUR}>
            <Figure
              label="Time"
              value={formatHoursShort(summary.timeBreakdown.totalMinutes)}
              notes={[
                estimate > 0 ? (
                  `of ${formatHoursShort(estimate)} estimated`
                ) : (
                  <Button key="set" variant="link" size="inline" className="text-xs" onClick={() => setEstimatesOpen(true)}>
                    Set estimates
                  </Button>
                ),
              ]}
            />
            <Figure
              label="Invoiced"
              value={formatMinor(fixed?.invoicedMinor ?? 0, currency)}
              notes={[`of ${formatMinor(fixed?.priceMinor ?? 0, currency)} fee`]}
            />
            <RevenueFigures
              profitability={summary.profitability}
              logged={summary.timeBreakdown.totalMinutes > 0}
              note={rate != null ? `${formatCurrencyPrecise(rate, currency)} per hour worked` : "Fixed fee"}
            />
          </Figures>
          <BudgetEstimatesModal open={estimatesOpen} onOpenChange={setEstimatesOpen} projectId={projectId} />
        </>
      )
    }
    case "non_billable":
      return (
        <Figures className={FOUR}>
          <Figure label="Time" value={formatHoursShort(summary.timeBreakdown.totalMinutes)} notes={["Non-billable"]} />
        </Figures>
      )
  }
}

function RevenueFigures({ profitability, logged, note }: { profitability?: Profitability; logged: boolean; note: string }) {
  if (!profitability) return null
  const { revenue, profit, marginPercent, currency } = profitability
  return (
    <>
      <Figure label="Revenue" value={formatCurrencyPrecise(revenue, currency)} notes={[note]} />
      <Figure
        label="Profit"
        value={
          logged ? <span className={profit < 0 ? "text-destructive" : undefined}>{formatCurrencyPrecise(profit, currency)}</span> : "—"
        }
        notes={[logged ? marginPercent !== null && `${marginPercent}% margin` : "No time logged yet"]}
      />
    </>
  )
}
