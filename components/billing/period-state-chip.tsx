import {
  INVOICE_STATUS_COPY,
  PERIOD_STATE_COPY,
  type InvoiceDisplayStatus,
  type PeriodState,
  type StateTone,
} from "@/convex/lib/billing/periodState"
import { Tag, type TagTone } from "@/components/ui/tag"

const TONE: Record<StateTone, TagTone> = {
  grey: "neutral",
  blue: "info",
  amber: "warning",
  green: "success",
  red: "destructive",
}

/** The period state chip: one vocabulary on every billing screen. Hover says what the state means. */
export function PeriodStateChip({ state, className }: { state: PeriodState; className?: string }) {
  const copy = PERIOD_STATE_COPY[state]
  return (
    <Tag tone={TONE[copy.tone]} dot title={copy.meaning} className={className}>
      {copy.chip}
    </Tag>
  )
}

/** An invoice's status chip: Draft · Invoiced · Past due · Paid · Void. */
export function InvoiceStateChip({ status, className }: { status: InvoiceDisplayStatus; className?: string }) {
  const copy = INVOICE_STATUS_COPY[status]
  return (
    <Tag tone={TONE[copy.tone]} dot className={className}>
      {copy.chip}
    </Tag>
  )
}
