import { Tag } from "@/components/ui/tag"
import { formatCurrencyPrecise } from "@/lib/format"

/** An hourly rate in one currency, as shown in the rate settings. */
export function RateBadge({
  amount,
  currency,
  suffix = "/h",
  onRemove,
}: {
  amount: number
  currency: string
  suffix?: string
  onRemove?: () => void
}) {
  return (
    <Tag className="tabular-nums" onRemove={onRemove} removeLabel={`Remove ${currency} rate`}>
      <span className="font-medium text-foreground">{formatCurrencyPrecise(amount, currency)}</span>
      {suffix} {currency}
    </Tag>
  )
}

export function NoRatesPlaceholder() {
  return <span className="text-xs text-muted-foreground">No rates set</span>
}
