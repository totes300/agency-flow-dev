import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor } from "./auth";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { planHoursAfter, type PlanHoursAfter } from "./mcpPlanHours";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import { runItem } from "./mcpWrites";
import { requireMember, requireTask } from "./mcpSaveTasks";
import type { SavePlanResult } from "./mcpWriteResults";
import { agentTaskCheck } from "../tasks/access";
import { changePlan, planTask } from "../tasks/planning";
import { assertSegmentRange, type PiecePatch } from "./planCore";
import { cutPiece, minutesLeft, MIN_PIECE_MINUTES, plannedMinutes, workingDays, type PiecePart, type PieceSpan } from "./planHours";
import { loadTaskPieces, loadTimeOffOf } from "./planReads";

/**
 * MCP `save_plan` (docs/prd-mcp.md §6, docs/prd-planner-v3.md §6): Planner
 * bars (plan segments: one member × one task × one date range × an amount of
 * time) in ONE mutation, all-or-nothing (I5), through the Planner's own write
 * path (convex/lib/planCore.ts) and its one calculation (planHours.ts):
 *
 * - Create (no `ref`) = scheduling a task on a member's row: `task`,
 *   `startDate`, optional `endDate` (default: the start, one day) and
 *   `member` (default: you). A task may have many bars (split sittings).
 * - Edit (`ref` = a bar's ID, from fetch("plan") or an earlier save_plan) =
 *   move / resize / move to another member's row. A bar's task never
 *   changes. Unscheduling is `delete` with the bar's ref (destructive, so it
 *   lives on the destructive tool).
 * - Amount: `minutes` is the bar's total, `minutesPerDay` that much on every
 *   working day of its (new) range and person. A new bar without one gets
 *   what is left of the estimate, else 2 hours a working day, and the result
 *   says which; an edited bar keeps its total.
 * - `split` cuts an existing bar in two and keeps the total: before `date`,
 *   or `minutes` of it on the same days, else in the middle. The new part may
 *   go to another member or other dates.
 * - Who: admins plan every row; members only their own row (create on it,
 *   touch their own bars, never move a bar to someone else), exactly
 *   `assertCanManagePlanFor`. Members schedule tasks they can open.
 * - Planning a member also assigns them to the task (tasks/planning.ts), with
 *   the activity and notification of any assignment; the row says so. The plan
 *   itself records neither: agents see it in fetch("changes") (planLog).
 *   Lane order is untouched, as in the app.
 * - The result carries the hours of every person and day the call touched
 *   (mcpPlanHours.ts): information, never a refusal.
 *
 * Read budget per item (at most MCP_BATCH_MAX = 25): the task ref ~5, a
 * member email one range per org member once per call, then the core — the
 * task or segment, the member's memberships, the task's bars and the days
 * off: under 25 ranges an item.
 */

export type SavePlanItem = {
  /** A bar's ID: edit or split it. Omit to schedule a new bar. */
  ref?: string;
  task?: string;
  /** The row: a member email or "me". */
  member?: string;
  startDate?: string;
  endDate?: string;
  minutes?: number;
  minutesPerDay?: number;
  split?: { date?: string; minutes?: number; member?: string; startDate?: string; endDate?: string };
};

type Row = SavePlanResult["items"][number];
type Segment = Doc<"planSegments">;

/** One call: what it reads once and the hours it will report. */
type Call = { ctx: MutationCtx; auth: McpAuthContext; resolver: RefResolver; hours: PlanHoursAfter };

async function daysOf(call: Call, piece: PieceSpan & { userId: Id<"users"> }): Promise<string[]> {
  return workingDays(piece, await loadTimeOffOf(call.ctx, call.auth.orgId, piece.userId, piece));
}

async function row(
  call: Call,
  segment: Segment,
  action: Row["action"],
  { assigned, ...more }: Pick<Row, "amount" | "splitFrom" | "assigned"> = {},
): Promise<Row> {
  const { ctx, auth } = call;
  const mayOpen = await agentTaskCheck(ctx, auth)(segment.taskId);
  const task = await ctx.db.get(segment.taskId);
  const member = await ctx.db.get(segment.userId);
  return {
    segmentId: segment._id,
    task: mayOpen ? { identifier: task?.identifier ?? segment.taskId, title: task?.title ?? "Deleted task" } : null,
    member: { id: segment.userId, name: member?.name ?? "Former member" },
    startDate: segment.startDate,
    endDate: segment.endDate,
    minutes: segment.minutes ?? null,
    workingDays: (await daysOf(call, segment)).length,
    ...more,
    ...(assigned ? { assigned } : {}),
    action,
  };
}

/** The total an item asks for; undefined when it names no amount. */
async function askedMinutes(
  call: Call,
  item: SavePlanItem,
  piece: PieceSpan & { userId: Id<"users"> },
): Promise<number | undefined> {
  if (item.minutesPerDay === undefined) return item.minutes;
  if (item.minutes !== undefined) throw new ConvexError("Pass minutes (the total) or minutesPerDay, not both.");
  assertSegmentRange(piece.startDate, piece.endDate);
  return item.minutesPerDay * (await daysOf(call, piece)).length;
}

/** Saves a change of a bar and notes the days before and after it. */
async function change(call: Call, segment: Segment, patch: PiecePatch) {
  const saved = await changePlan(call.ctx, call.auth, segment._id, patch);
  call.hours.piece(segment);
  call.hours.piece(saved.piece);
  return saved;
}

async function editItem(call: Call, item: SavePlanItem & { ref: string }): Promise<Row[]> {
  const resolved = await call.resolver.require(item.ref, "plan_segment");
  if (resolved.type !== "plan_segment") throw new Error(`Expected a planner bar, resolved a ${resolved.type}`);
  const segment = resolved.segment;
  if (item.task !== undefined) {
    throw new ConvexError("A bar's task cannot change: delete the bar and schedule the other task.");
  }
  assertCanManagePlanFor(call.auth, segment.userId);
  if (item.split !== undefined) return await splitItem(call, item, segment, item.split);

  // Partial merge onto the stored bar, like the Planner's drag / resize.
  const after = {
    userId: item.member !== undefined ? await requireMember(call.resolver, item.member) : segment.userId,
    startDate: item.startDate ?? segment.startDate,
    endDate: item.endDate ?? segment.endDate,
  };
  const minutes = await askedMinutes(call, item, after);
  const unchanged =
    after.userId === segment.userId &&
    after.startDate === segment.startDate &&
    after.endDate === segment.endDate &&
    (minutes === undefined || minutes === segment.minutes);
  const saved = await change(call, segment, { ...after, minutes });
  return [await row(call, saved.piece, unchanged ? "unchanged" : "updated", { assigned: saved.assigned })];
}

/** The two parts of a split before anybody else or other dates come in: together exactly the bar's total. */
function cut(segment: Segment, days: readonly string[], parts: [PiecePart, PiecePart] | null, split: NonNullable<SavePlanItem["split"]>): [PiecePart, PiecePart] {
  const total = segment.minutes ?? null;
  if (total !== null && total < 2 * MIN_PIECE_MINUTES) {
    throw new ConvexError(`This bar holds ${total} minutes; each part needs at least ${MIN_PIECE_MINUTES}`);
  }
  if (split.date !== undefined && days.length === 1) {
    throw new ConvexError(`This bar has only one working day (${days[0]}), so it cannot be cut before a date: split it by minutes`);
  }
  // With 30 minutes or more, only a date can leave one side without work.
  if (!parts) {
    throw new ConvexError(`There is no work on one side of ${split.date}: this bar's working days run from ${days[0]} to ${days[days.length - 1]}`);
  }
  if (split.minutes === undefined) return parts;
  if (total === null) throw new ConvexError("This bar has no hours to share out: set its minutes first");
  if (!Number.isInteger(split.minutes) || split.minutes < MIN_PIECE_MINUTES || split.minutes > total - MIN_PIECE_MINUTES) {
    throw new ConvexError(`split.minutes must be ${MIN_PIECE_MINUTES}–${total - MIN_PIECE_MINUTES}: this bar holds ${total} minutes`);
  }
  const [first, second] = split.date !== undefined ? parts : [segment, segment];
  return [
    { startDate: first.startDate, endDate: first.endDate, minutes: total - split.minutes },
    { startDate: second.startDate, endDate: second.endDate, minutes: split.minutes },
  ];
}

async function splitItem(call: Call, item: SavePlanItem, segment: Segment, split: NonNullable<SavePlanItem["split"]>): Promise<Row[]> {
  const others = [item.member, item.startDate, item.endDate, item.minutes, item.minutesPerDay];
  if (others.some((value) => value !== undefined)) {
    throw new ConvexError("split goes alone with ref: member, dates and minutes of the new part go inside split. Change the rest in another item");
  }
  if (split.endDate !== undefined && split.startDate === undefined) throw new ConvexError("split.endDate needs split.startDate");
  const { ctx, auth } = call;
  const timeOff = await loadTimeOffOf(ctx, auth.orgId, segment.userId, segment);
  if (split.date !== undefined) assertSegmentRange(split.date, split.date);
  const [keeps, goes] = cut(segment, workingDays(segment, timeOff), cutPiece(segment, timeOff, split.date), split);
  const userId = split.member !== undefined ? await requireMember(call.resolver, split.member) : segment.userId;
  const kept = await change(call, segment, keeps);
  const { piece: added, assigned } = await planTask(ctx, auth, {
    taskId: segment.taskId,
    userId,
    startDate: split.startDate ?? goes.startDate,
    endDate: split.endDate ?? split.startDate ?? goes.endDate,
    minutes: goes.minutes,
    // On the same row the new part keeps the lane, so nothing reshuffles.
    laneOrder: userId === segment.userId ? (segment.laneOrder ?? segment.createdAt) : undefined,
  });
  call.hours.piece(added);
  return [await row(call, kept.piece, "updated"), await row(call, added, "created", { splitFrom: segment._id, assigned })];
}

/** Which amount a bar got when nobody gave one: a day holds at most 24h, so a big estimate may not fit whole. */
function givenAmount(left: number | null, minutes: number | undefined): "estimate" | "estimate_part" | "default" {
  if (!left) return "default";
  return minutes !== undefined && minutes < Math.round(left) ? "estimate_part" : "estimate";
}

async function createItem(call: Call, item: SavePlanItem): Promise<Row[]> {
  const { ctx, auth, resolver } = call;
  if (item.split !== undefined) throw new ConvexError("split cuts an existing bar: pass its ref.");
  if (item.task === undefined || item.startDate === undefined) {
    throw new ConvexError("task and startDate are required to schedule a bar (or pass ref to change one).");
  }
  const task = await requireTask(resolver, item.task);
  const piece = {
    userId: item.member !== undefined ? await requireMember(resolver, item.member) : personIdOf(auth),
    startDate: item.startDate,
    endDate: item.endDate ?? item.startDate,
  };
  assertCanManagePlanFor(auth, piece.userId);
  const minutes = await askedMinutes(call, item, piece);
  // The core picks the amount nobody gave; here only which one it was.
  const left = minutes === undefined ? minutesLeft(task.estimateMinutes, plannedMinutes(await loadTaskPieces(ctx, auth.orgId, task._id))) : null;
  const { piece: segment, assigned } = await planTask(ctx, auth, { taskId: task._id, ...piece, minutes });
  call.hours.piece(segment);
  const amount = minutes === undefined ? { amount: givenAmount(left, segment.minutes) } : {};
  return [await row(call, segment, "created", { ...amount, assigned })];
}

/** Runs every item in order; the first failing item aborts the whole call (I5). */
export async function savePlan(ctx: MutationCtx, auth: McpAuthContext, items: readonly SavePlanItem[]): Promise<SavePlanResult> {
  const call: Call = { ctx, auth, resolver: createRefResolver(ctx, auth), hours: planHoursAfter(ctx, auth.orgId) };
  const results: Row[] = [];
  for (const [index, item] of items.entries()) {
    const label = item.ref ?? item.task ?? null;
    results.push(
      ...(await runItem(index, label, () =>
        item.ref !== undefined ? editItem(call, { ...item, ref: item.ref }) : createItem(call, item),
      )),
    );
  }
  return { tool: "save_plan", items: results, ...(await call.hours.result()) };
}
