import { PageHeader } from "@/components/page-header"
import { formatDateToYMD, formatHoursShort, formatLongDate } from "@/lib/format"

export function TodaySummary({ totalMinutes }: { totalMinutes: number }) {
  return (
    <PageHeader title="My Time" description={formatLongDate(formatDateToYMD(new Date()), { year: true })}>
      <div className="flex items-baseline gap-2">
        <span className="text-sm text-muted-foreground">Today</span>
        <span className="text-xl font-semibold tracking-tight tabular-nums">{formatHoursShort(totalMinutes)}</span>
      </div>
    </PageHeader>
  )
}
