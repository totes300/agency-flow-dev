import { formatHoursShort } from "./format"

/**
 * Frontend deriver for retainer usage display strings. The backend
 * (`convex/statements.ts`, `convex/invoices.ts`) returns state primitives
 * (`kind`, `closed`, `monthlyIncludedMinutes`); this file turns them into
 * the labels that ship to the user. Decision 2026-05-03 Q3.
 *
 * Single source of truth for the strings — both the Monthly Report and the
 * Invoice document call `getRetainerUsageLabels`.
 */

export type RetainerUsageState = {
  kind: "month" | "cycle";
  /** True for past/closed periods or finalized invoices; false mid-period. */
  closed: boolean;
  monthlyIncludedMinutes: number;
}

export type RetainerUsageLabels = {
  /** Total row label, e.g. "Cycle total" / "Cycle to date" / "Month total". */
  totalLabel: string;
  /** Balance column header, e.g. "Cycle balance" / "Balance". */
  balanceLabel: string;
  /** Subtitle next to the table title, e.g. "5h per month, rolls over". */
  subtitle: string;
}

export function getRetainerUsageLabels(state: RetainerUsageState): RetainerUsageLabels {
  const monthlyBudget = formatHoursShort(state.monthlyIncludedMinutes)
  if (state.kind === "cycle") {
    return {
      totalLabel: state.closed ? "Cycle total" : "Cycle to date",
      balanceLabel: "Cycle balance",
      subtitle: `${monthlyBudget} per month, rolls over`,
    }
  }
  return {
    totalLabel: "Month total",
    balanceLabel: "Balance",
    subtitle: `${monthlyBudget} per month`,
  }
}
