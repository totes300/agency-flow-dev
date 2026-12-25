"use client"

import type { ReactNode } from "react"
import { formatCurrency } from "@/lib/format"
import { Tag, type TagTone } from "@/components/ui/tag"

type PaymentTone = "due" | "success" | "neutral"

const TAG_TONE: Record<PaymentTone, TagTone> = {
  due: "warning",
  success: "success",
  neutral: "neutral",
}

/**
 * Shared "Payment" box rendered at the top of both invoice and monthly
 * report documents. The body (`children`) carries the document-specific
 * copy — this component owns layout, status tone, and amount formatting.
 */
export function DocumentPaymentSummary({
  amount,
  currency,
  status,
  tone,
  children,
}: {
  amount: number
  currency: string
  status: string
  tone: PaymentTone
  children: ReactNode
}) {
  return (
    <aside
      className="rounded-lg border bg-card px-5 py-4"
      aria-label="Payment summary"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">Payment</p>
        <Tag tone={TAG_TONE[tone]}>{status}</Tag>
      </div>
      <p className="text-3xl font-semibold tracking-tight tabular-nums">
        {formatCurrency(amount, currency)}
      </p>
      <p className="mt-2 text-sm text-foreground">{children}</p>
    </aside>
  )
}
