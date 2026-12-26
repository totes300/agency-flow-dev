import type { Doc } from "@/convex/_generated/dataModel"

export type BillingType = Doc<"projects">["billingType"]

/** How a project is billed, as the app names it. */
export const BILLING_TYPE_LABELS: Record<BillingType, string> = {
  fixed: "Fixed",
  t_and_m: "T&M",
  retainer: "Retainer",
  non_billable: "Non-billable",
}
