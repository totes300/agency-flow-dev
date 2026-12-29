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

/** An empty rate cell: the workspace default that applies instead, or that there is none. */
export function NoRatesPlaceholder({ fallback }: { fallback?: { amount: number; currency: string } }) {
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {fallback ? `Default ${formatCurrencyPrecise(fallback.amount, fallback.currency)}` : "No rates set"}
    </span>
  )
}
