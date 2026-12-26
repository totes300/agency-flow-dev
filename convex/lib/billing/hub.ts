/**
 * The Billing hub's read model: everything that needs a person, one row each
 * — a past-due invoice, a project with a period to review, a draft to issue
 * — plus the totals above the list and where every retainer stands today.
 * The page, the sidebar badge and the MCP `close_queue` report all read it,
 * so they cannot disagree.
 *
 * Reads only open time entries, never a project's settled history.
 * Callers authorize (admin).
 */

import type { GenericDatabaseReader } from "convex/server";
import type { DataModel, Doc, Id } from "../../_generated/dataModel";
import { priceDuePeriods, type DuePeriod } from "./autoClose";
import {
  isClosableProject,
  loadCloseContext,
  toPricingProject,
  toScopeProject,
  type BillingEntry,
  type CloseContext,
} from "./closeData";
import { billingTypeLabel, periodShortLabel } from "./labels";
import { absMonthOf, periodOfDate } from "./periods";
import { derivePeriodState, periodPrimaryAction, type PeriodState, type PrimaryAction } from "./periodState";
import { priceScope } from "./pricing";
import { toPeriodInvoice, type BillingSettings, type PeriodInvoice } from "./projectPeriods";
import { scopeOf } from "./scope";

type Reader = { db: GenericDatabaseReader<DataModel> };

// ─── Response types (the UI's contract) ──────────────────────────────────────

/** Row groups in the order the page lists them. */
export const HUB_GROUPS = ["past_due", "needs_rate", "ready_to_invoice", "ready_to_close", "draft"] as const;
export type HubGroup = (typeof HUB_GROUPS)[number];

type HubProject = {
  projectId: Id<"projects">;
  projectName: string;
  clientName: string;
  billingType: Doc<"projects">["billingType"];
  typeLabel: string;
};

export type HubRow = HubProject & {
  key: string;
  group: HubGroup;
  currency: string;
  /** Null on a fixed-fee invoice. `key` is the workspace URL token (YYYY-MM). */
  period: { key: string; label: string } | null;
  /** Further periods of the project that need a person after this one. */
  waitingCount: number;
  /** Billable time of the period; null on a fixed-fee invoice. */
  usedMinutes: number | null;
  /** The retainer's allowance for the period; null when there is none. */
  includedMinutes: number | null;
  /** Null when the overage has no rate yet. */
  amountMinor: number | null;
  invoice: PeriodInvoice | null;
  action: PrimaryAction;
};

export type RetainerRow = HubProject & {
  periodLabel: string;
  periodEnd: string;
  usedMinutes: number;
  includedMinutes: number;
};

export type MoneyTotal = { currency: string; minor: number };

export type HubData = {
  /** Today in the org timezone (YYYY-MM-DD). */
  today: string;
  rows: HubRow[];
  /** One total per currency, never added together. */
  totals: {
    /** Every period waiting to be invoiced (drafts and retainer fees excluded). */
    unbilled: MoneyTotal[];
    /** The part of `unbilled` that can be reviewed right now. */
    readyNow: MoneyTotal[];
    missingRateCount: number;
    drafts: MoneyTotal[];
    draftCount: number;
    unpaid: MoneyTotal[];
    unpaidCount: number;
    pastDueCount: number;
  };
  /** The period running today for every active retainer, least time left first. */
  retainers: RetainerRow[];
};

// ─── Money ───────────────────────────────────────────────────────────────────

class Totals {
  private byCurrency = new Map<string, number>();
  add(currency: string, minor: number) {
    if (minor !== 0) this.byCurrency.set(currency, (this.byCurrency.get(currency) ?? 0) + minor);
  }
  list(): MoneyTotal[] {
    return [...this.byCurrency]
      .map(([currency, minor]) => ({ currency, minor }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
  }
}

// ─── Projects ────────────────────────────────────────────────────────────────

/** Whether a project's due periods need a person at all (the rest close by themselves). */
export function needsReview(due: { automatic: boolean }[]): boolean {
  return due.some((d) => !d.automatic);
}

function dueState(due: DuePeriod, todayStr: string): PeriodState {
  return derivePeriodState({
    periodEnded: true,
    liveClose: null,
    invoice: null,
    amountMinor: due.price.amountMinor,
    missingRate: due.price.issues.includes("missing-overage-rate"),
    todayOrgTz: todayStr,
  });
}

/** The project's one row: its oldest due period, when anything due needs a person. */
function reviewRow(base: HubProject, c: CloseContext, due: DuePeriod[], todayStr: string): HubRow | null {
  if (!needsReview(due)) return null;
  const [first, ...later] = due;
  const state = dueState(first, todayStr) as HubGroup;
  return {
    ...base,
    key: `${base.projectId}:${first.period.start.slice(0, 7)}`,
    group: state,
    currency: c.currency,
    period: { key: first.period.start.slice(0, 7), label: periodShortLabel(first.period.start, first.period.end) },
    waitingCount: later.filter((d) => !d.automatic).length,
    usedMinutes: first.price.usageMinutes,
    includedMinutes: c.project.billingType === "retainer" ? first.price.includedMinutes : null,
    amountMinor: state === "needs_rate" ? null : first.price.amountMinor,
    invoice: null,
    action: periodPrimaryAction(state, { isCommittable: true })!,
  };
}

function retainerRow(base: HubProject, c: CloseContext, todayStr: string): RetainerRow | null {
  const { project } = c;
  if (project.billingType !== "retainer" || project.retainerStatus === "inactive") return null;
  if (!project.startDate || project.startDate > todayStr || !project.includedMinutesPerMonth) return null;
  const grid = toScopeProject(project);
  const period = periodOfDate(grid, todayStr);
  const { usageMinutes, includedMinutes } = priceScope({
    project: toPricingProject(project, c.currency),
    period,
    members: scopeOf<BillingEntry>({ project: grid, entries: c.entries, liveCloses: c.livePeriods, period }),
    roundingMinutes: 1,
    todayStr,
  });
  return {
    ...base,
    periodLabel: periodShortLabel(period.start, period.end),
    periodEnd: period.end,
    usedMinutes: usageMinutes,
    includedMinutes,
  };
}

// ─── Invoices ────────────────────────────────────────────────────────────────

const invoicesByStatus = (ctx: Reader, orgId: string, status: "draft" | "invoiced") =>
  ctx.db
    .query("invoices")
    .withIndex("by_orgId_status", (q) => q.eq("orgId", orgId).eq("status", status))
    .collect();

async function invoiceRow(
  ctx: Reader,
  base: HubProject,
  doc: Doc<"invoices">,
  invoice: PeriodInvoice,
  group: "draft" | "past_due",
): Promise<HubRow> {
  const close = doc.closeId ? await ctx.db.get(doc.closeId) : null;
  return {
    ...base,
    // The type the period was billed under, even if the terms changed since.
    typeLabel: close
      ? billingTypeLabel({
          billingType: close.kind,
          rolloverEnabled: true,
          cycleLength: absMonthOf(close.periodEnd) - absMonthOf(close.periodStart) + 1,
        })
      : base.typeLabel,
    key: doc._id,
    group,
    currency: doc.currency,
    period: close
      ? { key: close.periodStart.slice(0, 7), label: periodShortLabel(close.periodStart, close.periodEnd) }
      : null,
    waitingCount: 0,
    usedMinutes: close ? close.usageMinutes : null,
    includedMinutes: close?.kind === "retainer" ? close.includedMinutes : null,
    amountMinor: doc.totalMinor,
    invoice,
    action: periodPrimaryAction(group, { isCommittable: false })!,
  };
}

// ─── Builder ─────────────────────────────────────────────────────────────────

export async function buildHub(ctx: Reader, orgId: string, settings: BillingSettings): Promise<HubData> {
  const { todayStr } = settings;
  const projects = await ctx.db
    .query("projects")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .collect();
  const projectById = new Map(projects.map((p) => [p._id, p]));
  const clientNames = new Map<Id<"clients">, string | null>();
  const baseOf = async (project: Doc<"projects">): Promise<HubProject | null> => {
    if (!clientNames.has(project.clientId)) {
      const client = await ctx.db.get(project.clientId);
      clientNames.set(project.clientId, client && client.orgId === orgId ? client.name : null);
    }
    const clientName = clientNames.get(project.clientId) ?? null;
    if (clientName === null) return null;
    return {
      projectId: project._id,
      projectName: project.name,
      clientName,
      billingType: project.billingType,
      typeLabel: billingTypeLabel(project),
    };
  };

  const rows: HubRow[] = [];
  const retainers: RetainerRow[] = [];
  const [unbilled, readyNow, drafts, unpaid] = [new Totals(), new Totals(), new Totals(), new Totals()];
  let missingRateCount = 0;

  for (const project of projects) {
    if (project.archivedAt || !isClosableProject(project)) continue;
    const base = await baseOf(project);
    if (!base) continue;
    const c = await loadCloseContext(ctx, orgId, project._id, { openOnly: true });
    const due = priceDuePeriods(c, settings);
    for (const [i, { price }] of due.entries()) {
      if (price.issues.length > 0) missingRateCount += 1;
      unbilled.add(c.currency, price.amountMinor);
      if (i === 0) readyNow.add(c.currency, price.amountMinor);
    }
    const row = reviewRow(base, c, due, todayStr);
    if (row) rows.push(row);
    const retainer = retainerRow(base, c, todayStr);
    if (retainer) retainers.push(retainer);
  }

  // Money already on an invoice is owed even when its project is archived.
  const draftDocs = await invoicesByStatus(ctx, orgId, "draft");
  const issuedDocs = await invoicesByStatus(ctx, orgId, "invoiced");
  let pastDueCount = 0;
  for (const doc of [...draftDocs, ...issuedDocs]) {
    const invoice = toPeriodInvoice(doc, todayStr);
    (doc.status === "draft" ? drafts : unpaid).add(doc.currency, doc.totalMinor);
    if (invoice.status === "past_due") pastDueCount += 1;
    if (invoice.status !== "draft" && invoice.status !== "past_due") continue;
    const project = projectById.get(doc.projectId);
    const base = project ? await baseOf(project) : null;
    if (base) rows.push(await invoiceRow(ctx, base, doc, invoice, invoice.status));
  }

  const sortKey = (r: HubRow) => (r.group === "past_due" ? r.invoice?.dueDate : r.period?.key) ?? "";
  rows.sort(
    (a, b) =>
      HUB_GROUPS.indexOf(a.group) - HUB_GROUPS.indexOf(b.group) ||
      sortKey(a).localeCompare(sortKey(b)) ||
      a.projectName.localeCompare(b.projectName),
  );
  const left = (r: RetainerRow) => r.includedMinutes - r.usedMinutes;
  retainers.sort((a, b) => left(a) - left(b) || a.projectName.localeCompare(b.projectName));

  return {
    today: todayStr,
    rows,
    totals: {
      unbilled: unbilled.list(),
      readyNow: readyNow.list(),
      missingRateCount,
      drafts: drafts.list(),
      draftCount: draftDocs.length,
      unpaid: unpaid.list(),
      unpaidCount: issuedDocs.length,
      pastDueCount,
    },
    retainers,
  };
}
