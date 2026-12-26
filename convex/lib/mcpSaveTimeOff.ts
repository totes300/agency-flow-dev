import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { planHoursAfter, type PlanHoursAfter } from "./mcpPlanHours";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import { runItem } from "./mcpWrites";
import { requireMember } from "./mcpSaveTasks";
import type { SaveTimeOffResult } from "./mcpWriteResults";
import { addTimeOff, changeTimeOff } from "./planCore";
import { timeOffDays } from "./planHours";
import { loadTimeOffOf } from "./planReads";
import { visibleKind } from "./timeOffVisibility";
import type { TimeOffKind } from "./validators";

/**
 * MCP `save_time_off` (docs/prd-planner-v3.md §6): a person's time off or a
 * public holiday, added or (with `ref`) changed, in ONE mutation,
 * all-or-nothing (I5), through the Planner's own write path (planCore.ts).
 * Taking it off again is `delete`.
 *
 * - Whose: `member` (default: you) or `everyone: true`, a public holiday.
 * - Who: admins everybody's and the holidays, members their own; the core
 *   checks that before anything about the entry is said, so an error never
 *   tells why somebody is away.
 * - Bars on those days are not touched: their hours move to the person's
 *   other working days, and the result shows where they went.
 *
 * Read budget per item: a member email one range per org member once per
 * call, then under 10 ranges.
 */

export type SaveTimeOffItem = {
  /** An entry to change; omit to add one. */
  ref?: string;
  /** Whose: an email or "me". */
  member?: string;
  everyone?: boolean;
  kind?: TimeOffKind;
  /** Public holidays only; null clears. */
  name?: string | null;
  startDate?: string;
  endDate?: string;
};

type Row = SaveTimeOffResult["items"][number];

async function row(ctx: MutationCtx, auth: McpAuthContext, entry: Doc<"timeOff">, action: Row["action"]): Promise<Row> {
  const { userId } = entry;
  return {
    timeOffId: entry._id,
    member: userId ? { id: userId, name: (await ctx.db.get(userId))?.name ?? "Former member" } : null,
    kind: visibleKind(auth, entry),
    name: entry.name ?? null,
    startDate: entry.startDate,
    endDate: entry.endDate,
    workingDays: timeOffDays(entry, userId ? await loadTimeOffOf(ctx, auth.orgId, userId, entry) : []),
    action,
  };
}

async function saveItem(
  ctx: MutationCtx,
  auth: McpAuthContext,
  resolver: RefResolver,
  hours: PlanHoursAfter,
  item: SaveTimeOffItem,
): Promise<Row> {
  if (item.everyone && item.member !== undefined) throw new ConvexError("Pass member or everyone, not both.");
  const userId = item.everyone ? null : item.member !== undefined ? await requireMember(resolver, item.member) : undefined;
  const kind = item.kind ?? (item.everyone ? "holiday" : undefined);
  const { name, startDate, endDate } = item;

  if (item.ref !== undefined) {
    const resolved = await resolver.require(item.ref, "time_off");
    if (resolved.type !== "time_off") throw new Error(`Expected time off, resolved a ${resolved.type}`);
    const before = resolved.entry;
    const saved = await changeTimeOff(ctx, auth, before._id, { userId, kind, name, startDate, endDate });
    hours.timeOff(before);
    hours.timeOff(saved);
    const unchanged = (["userId", "kind", "name", "startDate", "endDate"] as const).every((f) => saved[f] === before[f]);
    return await row(ctx, auth, saved, unchanged ? "unchanged" : "updated");
  }

  if (startDate === undefined) throw new ConvexError("startDate is required to add time off (or pass ref to change one).");
  if (kind === undefined) {
    throw new ConvexError("kind is required: vacation, sick or other. A public holiday is everyone: true.");
  }
  const saved = await addTimeOff(ctx, auth, {
    userId: userId === undefined ? personIdOf(auth) : userId,
    kind,
    name,
    startDate,
    endDate: endDate ?? startDate,
  });
  hours.timeOff(saved);
  return await row(ctx, auth, saved, "created");
}

/** Runs every item in order; the first failing item aborts the whole call (I5). */
export async function saveTimeOff(
  ctx: MutationCtx,
  auth: McpAuthContext,
  items: readonly SaveTimeOffItem[],
): Promise<SaveTimeOffResult> {
  const resolver = createRefResolver(ctx, auth);
  const hours = planHoursAfter(ctx, auth.orgId);
  const results: Row[] = [];
  for (const [index, item] of items.entries()) {
    const label = item.ref ?? item.member ?? null;
    results.push(await runItem(index, label, () => saveItem(ctx, auth, resolver, hours, item)));
  }
  return { tool: "save_time_off", items: results, ...(await hours.result()) };
}

/** A stored result shown again: the caller may have lost the right to know a kind since. */
export function maskTimeOffResult(auth: McpAuthContext, result: SaveTimeOffResult): SaveTimeOffResult {
  return {
    ...result,
    items: result.items.map((item) =>
      item.kind === "off" ? item : { ...item, kind: visibleKind(auth, { userId: item.member?.id, kind: item.kind }) },
    ),
  };
}
