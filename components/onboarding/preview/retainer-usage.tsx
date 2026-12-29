import { Cell, DocumentTable, HeadCell, LINES_BODY, type DocumentSize } from "@/components/onboarding/preview/document-table"
import { Value } from "@/components/onboarding/preview/value"
import { TableBody, TableFooter, TableHeader, TableRow } from "@/components/ui/table"
import { formatHoursShort } from "@/lib/format"
import type { PreviewUsage, PreviewUsageRow } from "@/lib/onboarding/preview-numbers"
import { formatBalance } from "@/lib/onboarding/preview-text"
import { getRetainerUsageLabels } from "@/lib/retainerLabels"
import { cn } from "@/lib/utils"

const ROWS: Record<DocumentSize, string> = { window: "[&_td]:h-8", phone: "[&_td]:h-7" }

/** A longer cycle shows how it starts and how it ends. */
const MOST_ROWS = 4
const SHOWN_AT_START = 2

/** The usage table of a retainer invoice (`components/document/retainer-usage-table.tsx`), long cycles shortened. */
export function RetainerUsage({ usage, size, smallClassName }: { usage: PreviewUsage; size: DocumentSize; smallClassName: string }) {
  const { rows, total } = usage
  const labels = getRetainerUsageLabels({
    kind: usage.isCycle ? "cycle" : "month",
    closed: true,
    monthlyIncludedMinutes: usage.minutesPerMonth,
  })
  const [perMonth, rollsOver] = labels.subtitle.split(", ")
  const shortened = rows.length > MOST_ROWS

  return (
    <section>
      <div className="mb-1.5 flex items-baseline justify-between gap-4">
        <h3 className="font-medium">Retainer usage</h3>
        <p className={smallClassName}>
          <Value of="includedHours" text={total && perMonth} placeholder="Hours per month" />
          {rollsOver ? (
            <>
              {", "}
              <Value of="rollover" text={rollsOver} />
            </>
          ) : null}
        </p>
      </div>
      <DocumentTable size={size} className={cn(size === "window" && "@max-[440px]/page:[&_:is(td,th)]:not-first:pl-2.5")}>
        <TableHeader>
          <TableRow>
            <HeadCell>Month</HeadCell>
            <HeadCell>Available</HeadCell>
            <HeadCell>Used</HeadCell>
            <HeadCell>{labels.balanceLabel}</HeadCell>
          </TableRow>
        </TableHeader>
        <TableBody className={cn(LINES_BODY, ROWS[size])}>
          {(shortened ? rows.slice(0, SHOWN_AT_START) : rows).map((row) => (
            <UsageRow key={row.label} row={row} />
          ))}
          {shortened ? (
            <>
              <TableRow>
                <Cell colSpan={4} className="text-muted-foreground">
                  {rows.length - SHOWN_AT_START - 1} more months
                </Cell>
              </TableRow>
              <UsageRow row={rows[rows.length - 1]} />
            </>
          ) : null}
        </TableBody>
        <TableFooter className={cn("border-0 bg-transparent", ROWS[size])}>
          <TableRow>
            <Cell>
              <Value of={usage.isCycle ? "cycleLength" : undefined} text={labels.totalLabel} />
            </Cell>
            <Cell>
              <Value text={total && formatHoursShort(total.available)} />
            </Cell>
            <Cell>
              <Value text={total && formatHoursShort(total.used)} />
            </Cell>
            <Cell className={cn(total && "text-destructive")}>
              <Value text={total && `${formatHoursShort(-total.balance)} over`} running />
            </Cell>
          </TableRow>
        </TableFooter>
      </DocumentTable>
    </section>
  )
}

function UsageRow({ row: { label, hours } }: { row: PreviewUsageRow }) {
  return (
    <TableRow>
      <Cell>{label}</Cell>
      <Cell>
        <Value text={hours && formatHoursShort(hours.available)} />
      </Cell>
      <Cell>
        <Value text={hours && formatHoursShort(hours.used)} />
      </Cell>
      <Cell className={cn(hours && hours.balance < 0 && "text-destructive")}>
        <Value text={hours && formatBalance(hours.balance)} running />
      </Cell>
    </TableRow>
  )
}
