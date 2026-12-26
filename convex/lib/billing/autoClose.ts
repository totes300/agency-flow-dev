/**
 * Automatic close: a retainer period that ended with nothing to invoice
 * closes by itself on the 5th of the following month, oldest first. It stops
 * at the first period that needs a person:
 *
 *   - there is money to invoice, or the overage has no rate;
 *   - someone released the period before (reopened it, deleted its draft or
 *     voided its invoice) — the system never closes it behind their back;
 *   - T&M: billable time worth 0 means a missing rate, so a person decides;
 *   - a retainer period holds time that carries a price of its own: it was
 *     tracked as T&M before the billing type changed, and closing drops it;
 *   - the period ended before the project was made: its time is still to be
 *     entered, and after a close that time would count for the current month.
 *
 * The days until the 5th leave room for time logged late.
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { getOrgSettings } from "../orgHelpers";
import { ORG_TIMEZONE_FALLBACK, getDateInTimezone, isTimezone } from "../timer";
import { loadCloseContext, toPricingProject, toScopeProject, type BillingEntry, type CloseContext } from "./closeData";
import { applyClosePlan, planClose } from "./closeLifecycle";
import { absMonthOf, monthKeyFromAbs, type Period } from "./periods";
import { priceScope, type PriceResult } from "./pricing";
import { duePeriods, isPeriodClosed, scopeOf, type ScopeMember } from "./scope";

export const AUTO_CLOSE_DAY = 5;

/**
 * The off switch (docs/runbooks/mcp-deployment.md): with the Convex variable
 * `BILLING_AUTO_CLOSE_DISABLED` set to "true" nothing closes by itself, neither
 * at night nor after a person's close. Closing by hand is unchanged.
 */
export const autoCloseDisabled = (): boolean => process.env.BILLING_AUTO_CLOSE_DISABLED === "true";

/** Periods closed per transaction; a longer backlog continues in the next one. */
const MAX_PER_RUN = 12;

/** The day (YYYY-MM-DD) a period with nothing to invoice closes by itself. */
export function autoCloseDate(period: Period): string {
  return `${monthKeyFromAbs(absMonthOf(period.end) + 1)}-${String(AUTO_CLOSE_DAY).padStart(2, "0")}`;
}

export type DuePeriod = {
  period: Period;
  price: PriceResult;
  /** Closes without a person once its day comes and nothing older is open. */
  automatic: boolean;
};

/** Every due period of a project with its live price, oldest first. */
export function priceDuePeriods(
  c: CloseContext,
  settings: { todayStr: string; roundingMinutes: number; timezone: string },
): DuePeriod[] {
  const project = toScopeProject(c.project);
  const pricing = toPricingProject(c.project, c.currency);
  const shared = { project, entries: c.entries, liveCloses: c.livePeriods };
  return duePeriods({ ...shared, todayStr: settings.todayStr }).map((period) => {
    const members = scopeOf<BillingEntry>({ ...shared, period });
    const price = priceScope({
      project: pricing,
      period,
      members,
      roundingMinutes: c.project.billingType === "retainer" ? 1 : settings.roundingMinutes,
      todayStr: settings.todayStr,
    });
    return { period, price, automatic: closesAutomatically(c, period, price, members, settings.timezone) };
  });
}

export function closesAutomatically(
  c: CloseContext,
  period: Period,
  price: PriceResult,
  members: ScopeMember<BillingEntry>[],
  timezone: string,
): boolean {
  return (
    c.project.billingType === "retainer" &&
    period.end >= getDateInTimezone(c.project.createdAt, timezone) &&
    price.amountMinor === 0 &&
    price.issues.length === 0 &&
    !members.some(({ entry }) => entry.isBillable && entry.billableRateMinor > 0) &&
    !isPeriodClosed(period, c.releasedPeriods)
  );
}

/**
 * Closes the project's due periods that need no person, oldest first.
 * `more` is true when the per-transaction cap was reached.
 */
export async function autoCloseProject(
  ctx: MutationCtx,
  orgId: string,
  projectId: Id<"projects">,
): Promise<{ closedCount: number; more: boolean }> {
  if (autoCloseDisabled()) return { closedCount: 0, more: false };
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== orgId || project.archivedAt || project.billingType !== "retainer") {
    return { closedCount: 0, more: false };
  }
  const orgSettings = await getOrgSettings(ctx, orgId);
  const timezone = orgSettings && isTimezone(orgSettings.timezone) ? orgSettings.timezone : ORG_TIMEZONE_FALLBACK;
  const settings = { timezone, todayStr: getDateInTimezone(Date.now(), timezone), roundingMinutes: 1 };
  const c = await loadCloseContext(ctx, orgId, projectId, { openOnly: true });
  let closedCount = 0;
  // Closing a period locks only its own time and never changes a later one, so one pricing pass is enough.
  for (const { period, automatic } of priceDuePeriods(c, settings)) {
    if (!automatic || autoCloseDate(period) > settings.todayStr) break;
    if (closedCount === MAX_PER_RUN) return { closedCount, more: true };
    const plan = await planClose(ctx, orgId, { projectId, periodStart: period.start }, c);
    await applyClosePlan(ctx, { orgId }, plan);
    // Keep the loaded context in step with what was just written.
    for (const { entry } of plan.members) entry.locked = true;
    c.livePeriods.push(period);
    closedCount += 1;
  }
  return { closedCount, more: false };
}
