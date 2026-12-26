import { BanIcon, LockIcon } from "lucide-react"

import { Tag } from "@/components/ui/tag"

/**
 * A time entry's billing state, in the words `entryStatus()` returns:
 *
 *   open          billable, on no invoice, not settled
 *   draft         on a draft invoice (locked)
 *   closed        settled for any reason (locked); the why lives in the period view
 *   non_billable  not billable
 */
export type BillingState = "open" | "draft" | "closed" | "non_billable"

export function BillingStatusBadge({ state, className }: { state: BillingState; className?: string }) {
  switch (state) {
    case "non_billable":
      return <Tag icon={<BanIcon aria-hidden />} className={className}>Non-billable</Tag>
    case "open":
      return <Tag className={className}>Open</Tag>
    case "draft":
      return <Tag icon={<LockIcon aria-hidden />} className={className}>Draft</Tag>
    case "closed":
      return <Tag tone="success" icon={<LockIcon aria-hidden />} className={className}>Closed</Tag>
  }
}
