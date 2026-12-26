import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getAuthContext, personIdOf } from "./lib/auth";
import { assertValidDateString } from "./lib/dateValidation";
import { addTimeOff, changeTimeOff, removeTimeOff } from "./lib/planCore";
import { vacationDays } from "./lib/planHours";
import { loadPlanPeople, loadTimeOff, type PlanPerson } from "./lib/planReads";
import { visibleTimeOff, type VisibleTimeOff } from "./lib/timeOffVisibility";
import { timeOffKindValidator } from "./lib/validators";

/**
 * Time off (docs/prd-planner-v3.md): people's vacation, sick and other days,
 * and public holidays (no person). Everybody in the org sees who is off; the
 * kind goes through `visibleTimeOff`, because sick is private. Writes go
 * through lib/planCore.ts. Undoing a removal is a `save` without `id`.
 */

/** What overlaps the range, people and public holidays, by start date. */
export const list = query({
  args: { startDate: v.string(), endDate: v.string() },
  handler: async (ctx, args): Promise<VisibleTimeOff[]> => {
    const auth = await getAuthContext(ctx);
    assertValidDateString(args.startDate, "startDate");
    assertValidDateString(args.endDate, "endDate");
    if (args.startDate > args.endDate) throw new ConvexError("startDate must be on or before endDate");
    const entries = await loadTimeOff(ctx, auth.orgId, args.startDate, args.endDate);
    return entries.map((entry) => visibleTimeOff(auth, entry));
  },
});

export type TimeOffOverview = {
  /** Everybody with a row in the Planner, by name. */
  people: {
    user: PlanPerson;
    /** Vacation days in `year`, taken or planned, public holidays left out. */
    vacationDays: number;
    /** The caller may add time off for this person. */
    canEdit: boolean;
    entries: VisibleTimeOff[];
  }[];
  /** Public holidays. */
  everyone: { canEdit: boolean; entries: VisibleTimeOff[] };
};

/** The Time off tab: `entries` are the ones that end on or after `fromDate`, by start date. */
export const overview = query({
  args: { year: v.number(), fromDate: v.string() },
  handler: async (ctx, args): Promise<TimeOffOverview> => {
    const auth = await getAuthContext(ctx);
    assertValidDateString(args.fromDate, "fromDate");
    if (!Number.isInteger(args.year) || args.year < 2000 || args.year > 2100) throw new ConvexError("Invalid year");
    const newYear = `${args.year}-01-01`;
    const all = await loadTimeOff(ctx, auth.orgId, newYear < args.fromDate ? newYear : args.fromDate);
    const entriesOf = (userId: Id<"users"> | undefined) =>
      all.filter((e) => e.userId === userId && e.endDate >= args.fromDate).map((e) => visibleTimeOff(auth, e));
    return {
      people: (await loadPlanPeople(ctx, auth.orgId)).map((user) => ({
        user,
        vacationDays: vacationDays(user._id, args.year, all),
        canEdit: auth.isAdmin || user._id === personIdOf(auth),
        entries: entriesOf(user._id),
      })),
      everyone: { canEdit: auth.isAdmin, entries: entriesOf(undefined) },
    };
  },
});

/** Creates a time off, or with `id` changes one. `userId: null` with kind `holiday` = everyone. */
export const save = mutation({
  args: {
    id: v.optional(v.id("timeOff")),
    userId: v.union(v.id("users"), v.null()),
    kind: timeOffKindValidator,
    name: v.optional(v.string()),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, { id, ...input }): Promise<Id<"timeOff">> => {
    const auth = await getAuthContext(ctx);
    const saved = id ? await changeTimeOff(ctx, auth, id, input) : await addTimeOff(ctx, auth, input);
    return saved._id;
  },
});

export const remove = mutation({
  args: { id: v.id("timeOff") },
  handler: async (ctx, args): Promise<null> => {
    await removeTimeOff(ctx, await getAuthContext(ctx), args.id);
    return null;
  },
});
