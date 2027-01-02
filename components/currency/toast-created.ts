import { toast } from "sonner"

import { openRatesDialog, ratesOrgId } from "@/components/currency/rates-dialog-store"
import type { Currency } from "@/convex/lib/constants"

/** Says that a client or project is there. Where rates are still missing, the toast leads to them. */
export function toastCreated(name: string, { currency, missing }: { currency: Currency; missing: number }): void {
  const text = `${name} created`
  if (missing === 0) {
    toast.success(text)
    return
  }
  // The toast can outlive a switch to another workspace.
  const orgId = ratesOrgId()
  toast.success(text, {
    duration: 8000,
    action: { label: `Set ${currency} rates`, onClick: () => openRatesDialog(currency, orgId) },
  })
}
