/**
 * Billing read queries: the hub (To do, Retainers and the sidebar badge), a
 * project's periods and the Close workspace. Admin-only. The builders live in
 * `lib/billing/hub`, `lib/billing/projectPeriods` and `lib/billing/periodView`.
 */

import { v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { assertAdmin, requireAdmin, type AuthContext } from "./lib/auth";
import { getOrgSettings } from "./lib/orgHelpers";
import { ORG_TIMEZONE_FALLBACK, getDateInTimezone } from "./lib/timer";
import { computeCloseFlags, type CloseFlag, type RunningTimerInfo } from "./lib/closeFlags";
import { compareCloseRows } from "./lib/closeGroups";
import { buildHub, type HubData } from "./lib/billing/hub";
import { isClosableProject, loadCloseContext, toScopeProject, type CloseContext } from "./lib/billing/closeData";
import { monthLabel, periodSubjectLabel } from "./lib/billing/labels";
import { fromMinor, priceMinutesMinor, toMinor } from "./lib/billing/money";
import { nextPeriod, periodOfDate } from "./lib/billing/periods";
import { buildPeriodView, type PeriodMember, type PeriodView } from "./lib/billing/periodView";
import { effectivePeriod, skippedOutOf } from "./lib/billing/scope";
import { loadActiveTimers, type ActiveTimer } from "./lib/billing/timers";
import type { MonthlyBalanceRow, TimeLine } from "./lib/billing/pricing";
import type { CarriedReason } from "./lib/billing/scope";
import type { EntryCloseSnapshot } from "./lib/types";
import {
  buildProjectBillingPeriods,
  type PeriodRow,
  type ProjectBillingPeriods,
} from "./lib/billing/projectPeriods";

// ─── Response types ──────────────────────────────────────────────────────────

/** Workspace issues: a pricing issue, or an earlier period still open. */
export type WorkspaceIssue = "not-earliest-open" | "missing-overage-rate";

/**
 * One flat ledger row, structurally compatible with the project Time tab's
 * row (`components/projects/project-time-table.tsx`) so the Close workspace
 * renders through the same shared table. Close review state (carried /
 * skipped) rides along; grouping happens client-side via `lib/closeGroups`.
 */
export type CloseWorkspaceRow = EntryCloseSnapshot & {
  _id: Id<"timeEntries">;
  taskId: Id<"tasks">;
  taskTitle: string;
  userId: Id<"users">;
  userName: string;
  userImageUrl: string | undefined;
  date: string;
  /** Wall-clock start (epoch ms) — the edit modal re-anchors date changes to it. */
  startedAt: number;
  durationMinutes: number;
  note: string | undefined;
  isBillable: boolean;
  billableRate: number;
  workCategoryId: Id<"workCategories"> | undefined;
  workCategoryName: string | undefined;
  workCategoryColor: string | undefined;
  /** The close's invoice, for a committed period. */
  invoiceId: Id<"invoices"> | undefined;
  invoicePrefix: string | undefined;
  invoiceNumber: number | undefined;
  invoiceStatus: "draft" | "invoiced" | "paid" | "void" | undefined;
  invoiceDueDate: string | undefined;
  /**
   * Server-computed per-row amount (T&M only). The UI renders THIS and never
   * recomputes from rate × duration; totals always come from `pricing`.
   */
  amount: number | null;
  carried: boolean;
  carriedReason?: CarriedReason;
  /** "carried · <month>" label source — origin month key (YYYY-MM). */
  originMonthKey: string;
  originMonthLabel: string;
  /** True when this entry was skipped OUT of this period (renders collapsed, not counted). */
  skipped: boolean;
  /** For skipped rows — the period label it was deferred to (e.g. "July 2026"). */
  skippedToLabel: string | null;
};

export type CloseWorkspaceData = {
  project: {
    id: Id<"projects">;
    name: string;
    code: string;
    billingType: "fixed" | "retainer" | "t_and_m";
    rolloverEnabled: boolean;
    cycleLength: number | null;
    overageRate: number | null;
    includedMinutesPerMonth: number | null;
    monthlyFee: number | null;
    fixedPrice: number | null;
    /** Feeds the add/edit entry modal's assignee scoping. */
    teamMembers: Id<"users">[];
  };
  client: { id: Id<"clients">; name: string };
  currency: string;
  period: { start: string; end: string; label: string };
  /** Label of the period a skip lands in ("Skip → <next>"). null once closed. */
  nextPeriodLabel: string | null;
  billingType: "fixed" | "retainer" | "t_and_m";
  // Budget summary (raw, unrounded — from `pricing`).
  usageMinutes: number;
  includedMinutes: number;
  balanceMinutes: number;
  /** Billable minutes carried into this period — the ladder's opening row. */
  carriedInMinutes: number;
  /** Retainer balance ladder (one row per period month); [] for T&M. */
  monthlyBalances: MonthlyBalanceRow[];
  /** Balance over the months that have started — the honest mid-cycle number. */
  balanceToDateMinutes: number;
  /** period.end < today — picks "Ending balance" vs "Balance to date" copy. */
  periodElapsed: boolean;
  overageMinutes: number;
  overageRate: number | null;
  overageAmount: number;
  amount: number;
  withinBudget: boolean;
  committable: boolean;
  /** The period has a live close: the ledger is its frozen snapshot. */
  isClosed: boolean;
  /** The live close's invoice while it is still a draft ("Open draft" banner). */
  coveringDraft: { id: Id<"invoices">; prefix: string; number: number | null } | null;
  issues: WorkspaceIssue[];
  totalLoggedMinutes: number;
  /** Org timezone — client-side date-axis grouping must bucket with it. */
  timezone: string;
  /** Flat ledger rows in canonical display order (`compareCloseRows`). */
  entries: CloseWorkspaceRow[];
  /** Review flags from the pure `closeFlags` module (ordered blocking→warning→info). */
  flags: CloseFlag[];
  /**
   * The period as the project page sees it (docs/prd-project-billing-redesign.md
   * §10): state chip, blocker, undo items, invoice and documents. Null for a
   * period the project's rows do not list (an empty ended T&M month).
   */
  periodRow: PeriodRow | null;
  /** T&M: what the period bills per rate, highest amount first. [] for a retainer. */
  rateLines: { rateMinor: number; billedMinutes: number; amountMinor: number }[];
  /** Later periods of the project that also wait for a person, oldest first. */
  later: Pick<PeriodRow, "key" | "label" | "amountMinor" | "missingRate">[];
  /** Today in the org timezone. */
  today: string;
};

// ─── Shared ──────────────────────────────────────────────────────────────────

type ViewSettings = { timezone: string; todayStr: string; roundingMinutes: number };

async function viewSettings(ctx: QueryCtx, orgId: string): Promise<ViewSettings> {
  const s = await getOrgSettings(ctx, orgId);
  const timezone = s?.timezone ?? ORG_TIMEZONE_FALLBACK;
  return {
    timezone,
    todayStr: getDateInTimezone(Date.now(), timezone),
    roundingMinutes: s?.roundingMinutes ?? 1,
  };
}

/** Review flags of an OPEN period (a closed ledger has nothing left to review). */
export function flagsFor(view: PeriodView, runningTimers: RunningTimerInfo[]): CloseFlag[] {
  if (view.liveClose) return [];
  return computeCloseFlags({
    scope: {
      issues: view.price.issues,
      entries: view.members.map((m) => ({
        entryId: m.entry._id,
        note: m.doc?.note,
        durationMinutes: m.entry.minutes,
        carried: m.carried !== undefined,
        carriedReason: m.carried,
        originMonthKey: m.entry.date.slice(0, 7),
      })),
    },
    runningTimers,
  });
}

export function timersIn(
  timers: ActiveTimer[],
  taskIds: Set<string>,
  period: { start: string; end: string },
): RunningTimerInfo[] {
  return timers
    .filter((t) => taskIds.has(t.taskIdStr) && t.dateStr >= period.start && t.dateStr <= period.end)
    .map((t) => ({ userId: t.userId }));
}

export async function projectTaskIds(ctx: QueryCtx, orgId: string, projectId: Id<"projects">) {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .collect();
  return new Map(tasks.map((t) => [t._id.toString(), t.title]));
}

// ─── Project periods ─────────────────────────────────────────────────────────

/**
 * The project page's billing read model (docs/prd-project-billing-redesign.md
 * §6.1): every period with its server-derived state, action and undo, the
 * tab counts and totals. Fixed fee carries `fixed`; non-billable has no periods.
 */
export const getProjectBillingPeriods = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args): Promise<ProjectBillingPeriods | null> => {
    const { orgId } = await requireAdmin(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || project.orgId !== orgId) return null;
    const client = await ctx.db.get(project.clientId);
    if (!client || client.orgId !== orgId) return null;
    const settings = await viewSettings(ctx, orgId);
    return buildProjectBillingPeriods(ctx, orgId, project, client.currency, settings);
  },
});

// ─── Hub ─────────────────────────────────────────────────────────────────────

/** The Billing hub: rows that need a person, totals and where every retainer stands. */
export const getHub = query({
  args: {},
  handler: async (ctx): Promise<HubData> => await getHubForAuth(ctx, await requireAdmin(ctx)),
});

/** `getHub` for an already-built auth context (the MCP `close_queue` report, docs/prd-mcp.md). Admin-only. */
export async function getHubForAuth(ctx: QueryCtx, auth: AuthContext): Promise<HubData> {
  assertAdmin(auth);
  return buildHub(ctx, auth.orgId, await viewSettings(ctx, auth.orgId));
}

/** Sidebar badge: the number of rows in the hub's To do list. */
export const getToDoCount = query({
  args: {},
  handler: async (ctx): Promise<number> => (await getHubForAuth(ctx, await requireAdmin(ctx))).rows.length,
});

// ─── Workspace ───────────────────────────────────────────────────────────────

/** The Close workspace for one project period ("YYYY-MM", snapped to the grid). */
export const getCloseWorkspace = query({
  args: { projectId: v.id("projects"), period: v.string() },
  handler: async (ctx, args): Promise<CloseWorkspaceData | null> => {
    const { orgId } = await requireAdmin(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || project.orgId !== orgId || !isClosableProject(project)) return null;
    const m = args.period.match(/^(\d{4})-(\d{2})$/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;

    const settings = await viewSettings(ctx, orgId);
    const c = await loadCloseContext(ctx, orgId, project._id);
    const period = periodOfDate(toScopeProject(c.project), `${args.period}-01`);
    const view = await buildPeriodView(ctx, c, period, settings);
    const taskName = await projectTaskIds(ctx, orgId, project._id);
    const timers = await loadActiveTimers(ctx, orgId, settings.timezone);
    const flags = flagsFor(view, timersIn(timers, new Set(taskName.keys()), view.period));

    const rows = await workspaceRows(ctx, orgId, c, view, taskName);
    const model = await buildProjectBillingPeriods(ctx, orgId, project, c.currency, settings, c);
    const periodRow = model.periods.find((p) => p.start === view.period.start) ?? null;
    const closed = view.liveClose !== null;
    const draftInvoice =
      view.liveClose?.status === "draft" && view.liveClose.invoiceId
        ? await ctx.db.get(view.liveClose.invoiceId)
        : null;
    const earlierOpen = view.committable !== null && view.committable.start < view.period.start;
    const next = nextPeriod(toScopeProject(c.project), view.period);
    const price = view.price;

    return {
      project: {
        id: project._id,
        name: project.name,
        code: project.code,
        billingType: project.billingType,
        rolloverEnabled: project.rolloverEnabled ?? false,
        cycleLength: project.cycleLength ?? null,
        overageRate: project.overageRate ?? null,
        includedMinutesPerMonth: project.includedMinutesPerMonth ?? null,
        monthlyFee: project.monthlyFee ?? null,
        fixedPrice: project.fixedPrice ?? null,
        teamMembers: project.teamMembers ?? [],
      },
      client: { id: c.client._id, name: c.client.name },
      currency: c.currency,
      period: {
        start: view.period.start,
        end: view.period.end,
        label: periodSubjectLabel(view.period.start, view.period.end),
      },
      nextPeriodLabel: closed ? null : periodSubjectLabel(next.start, next.end),
      billingType: project.billingType,
      usageMinutes: price.usageMinutes,
      includedMinutes: price.includedMinutes,
      balanceMinutes: price.includedMinutes - price.usageMinutes,
      carriedInMinutes: price.carriedInMinutes,
      monthlyBalances: price.monthlyBalances,
      balanceToDateMinutes: price.balanceToDateMinutes,
      periodElapsed: view.period.end < settings.todayStr,
      overageMinutes: price.overageMinutes,
      // A closed period keeps the rate it was billed at.
      overageRate: price.overage?.rateMinor ? fromMinor(price.overage.rateMinor, c.currency) : (project.overageRate ?? null),
      overageAmount: fromMinor(price.overage?.amountMinor ?? 0, c.currency),
      amount: fromMinor(price.amountMinor, c.currency),
      withinBudget: price.withinBudget,
      committable: !closed && view.committable?.start === view.period.start,
      isClosed: closed,
      coveringDraft: draftInvoice
        ? { id: draftInvoice._id, prefix: draftInvoice.prefix, number: draftInvoice.number ?? null }
        : null,
      issues: [
        ...(earlierOpen && !closed ? (["not-earliest-open"] as const) : []),
        ...(closed ? [] : price.issues),
      ],
      totalLoggedMinutes: view.members.reduce((sum, m) => sum + m.entry.minutes, 0),
      timezone: settings.timezone,
      entries: rows,
      flags,
      periodRow,
      rateLines: project.billingType === "t_and_m" ? rateLines(price.lines) : [],
      later: model.periods
        .filter((p) => p.start > view.period.start && p.closeId === null && p.state !== "in_progress" && p.autoClosesOn === null)
        .map((p) => ({ key: p.key, label: p.label, amountMinor: p.amountMinor, missingRate: p.missingRate }))
        .reverse(),
      today: settings.todayStr,
    };
  },
});

/** Time lines summed by rate, so "hours × rate" can be read off next to the total. */
function rateLines(lines: TimeLine[]): CloseWorkspaceData["rateLines"] {
  const byRate = new Map<number, CloseWorkspaceData["rateLines"][number]>();
  for (const l of lines) {
    const sum = byRate.get(l.rateMinor) ?? { rateMinor: l.rateMinor, billedMinutes: 0, amountMinor: 0 };
    sum.billedMinutes += l.billedMinutes;
    sum.amountMinor += l.amountMinor;
    byRate.set(l.rateMinor, sum);
  }
  return [...byRate.values()].sort((a, b) => b.amountMinor - a.amountMinor);
}

/** Ledger rows: the period's members, plus (open periods) entries skipped out of it. */
async function workspaceRows(
  ctx: QueryCtx,
  orgId: string,
  c: CloseContext,
  view: PeriodView,
  taskName: Map<string, string>,
): Promise<CloseWorkspaceRow[]> {
  const users = new Map<string, { name: string; imageUrl: string | undefined }>();
  const categories = new Map<string, Doc<"workCategories"> | null>();
  const invoices = new Map<string, Doc<"invoices"> | null>();
  const isTm = c.project.billingType === "t_and_m";
  const close = view.liveClose;
  const closeSnapshot: EntryCloseSnapshot = close
    ? {
        closeStatus: close.status === "draft" ? "draft" : "final",
        closeKind: close.kind,
        closePeriodStart: close.periodStart,
        closePeriodEnd: close.periodEnd,
        closedAt: close.committedAt,
      }
    : {};

  async function row(
    doc: Doc<"timeEntries">,
    m: { minutes: number; isBillable: boolean; carried?: PeriodMember["carried"] },
    skippedTo: string | null,
  ): Promise<CloseWorkspaceRow> {
    const userKey = doc.userId.toString();
    if (!users.has(userKey)) {
      const u = await ctx.db.get(doc.userId);
      users.set(userKey, { name: u?.name ?? "Unknown", imageUrl: u?.imageUrl });
    }
    const catKey = doc.snapshotCategoryId?.toString();
    if (catKey && !categories.has(catKey)) {
      const cat = await ctx.db.get(doc.snapshotCategoryId!);
      categories.set(catKey, cat && cat.orgId === orgId ? cat : null);
    }
    const category = catKey ? categories.get(catKey) ?? null : null;
    const invoiceId = view.liveClose?.invoiceId;
    if (invoiceId && !invoices.has(invoiceId)) {
      const inv = await ctx.db.get(invoiceId);
      invoices.set(invoiceId, inv && inv.orgId === orgId ? inv : null);
    }
    const inv = invoiceId ? invoices.get(invoiceId) ?? null : null;
    const member = users.get(userKey)!;
    const origin = doc.date.slice(0, 7);
    return {
      _id: doc._id,
      taskId: doc.taskId,
      taskTitle: taskName.get(doc.taskId.toString()) ?? "Untitled task",
      userId: doc.userId,
      userName: member.name,
      userImageUrl: member.imageUrl,
      date: doc.date,
      startedAt: doc.startedAt,
      durationMinutes: m.minutes,
      note: doc.note || undefined,
      isBillable: m.isBillable,
      billableRate: doc.billableRate,
      workCategoryId: category?._id,
      workCategoryName: category?.name,
      workCategoryColor: category?.color,
      invoiceId: inv?._id,
      invoicePrefix: inv?.prefix,
      invoiceNumber: inv?.number,
      invoiceStatus: inv?.status,
      invoiceDueDate: inv?.dueDate,
      ...closeSnapshot,
      // Per-row display amount only — totals always come from `pricing`.
      amount:
        isTm && m.isBillable
          ? fromMinor(priceMinutesMinor(m.minutes, toMinor(doc.billableRate, c.currency)), c.currency)
          : null,
      carried: m.carried !== undefined,
      carriedReason: m.carried,
      originMonthKey: origin,
      originMonthLabel: monthLabel(origin),
      skipped: skippedTo !== null,
      skippedToLabel: skippedTo,
    };
  }

  const rows: CloseWorkspaceRow[] = [];
  for (const m of view.members) {
    if (!m.doc) continue;
    rows.push(await row(m.doc, { minutes: m.entry.minutes, isBillable: m.entry.isBillable, carried: m.carried }, null));
  }
  if (!view.liveClose) {
    const project = toScopeProject(c.project);
    for (const e of skippedOutOf({ project, entries: c.entries, liveCloses: c.livePeriods, period: view.period })) {
      const to = effectivePeriod(project, e, c.livePeriods);
      rows.push(await row(e.doc, { minutes: e.minutes, isBillable: e.isBillable }, periodSubjectLabel(to.start, to.end)));
    }
  }
  return rows.sort(compareCloseRows);
}

/**
 * Nothing in the app reads this any more. Tabs that were open before the
 * billing redesign went live still ask for it in their sidebar, and a missing
 * query would take the whole page down. Remove it one release later.
 */
export const getNavSignals = query({
  args: {},
  handler: async (ctx): Promise<{ needsActionCount: number; pastDueCount: number }> => {
    await requireAdmin(ctx);
    return { needsActionCount: 0, pastDueCount: 0 };
  },
});
