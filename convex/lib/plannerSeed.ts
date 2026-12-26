import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { isClosedCategory } from "../tasks/model";
import type { AuthContext } from "./auth";
import { addPiece, addTimeOff } from "./planCore";
import { loadPlanPeople } from "./planReads";
import { getDateInTimezone } from "./timer";
import { addDaysToDateString } from "./todayPlan";

const TASKS_WANTED = 7;

/**
 * The demo week behind `planner:seedDemo`: this week of a small team, planned
 * by an admin through the plan's own write path. It has a piece over several
 * days, an overbooked Tuesday, a piece without hours, a vacation, a sick day,
 * a public holiday on Friday, and one task that goes on next week. Fewer
 * people or tasks than it wants just get more of them each.
 */
export async function seedDemoWeek(ctx: MutationCtx, orgId: string) {
  const people = await loadPlanPeople(ctx, orgId);
  const planner = people.find((p) => p.role === "admin");
  const user = planner && (await ctx.db.get(planner._id));
  if (!user) throw new ConvexError(`Org ${orgId} has no admin to plan as`);
  const auth: AuthContext = { userId: user._id, orgId, orgRole: "admin", isAdmin: true, user };

  const tasks = (
    await ctx.db
      .query("tasks")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .take(200)
  )
    .filter((t) => !t.archivedAt && !t.parentTaskId && !isClosedCategory(t.statusCategory))
    .slice(0, TASKS_WANTED);
  if (tasks.length === 0) throw new ConvexError(`Org ${orgId} has no open tasks to plan`);

  // Wipe the plan and the time off so running it again gives the same week.
  // Straight from the tables: a reset is nobody's change, so nothing to log.
  let wiped = 0;
  for (const table of ["planSegments", "timeOff"] as const) {
    for (;;) {
      const batch = await ctx.db
        .query(table)
        .withIndex("by_orgId_startDate", (q) => q.eq("orgId", orgId))
        .take(500);
      if (batch.length === 0) break;
      for (const row of batch) await ctx.db.delete(row._id);
      wiped += batch.length;
    }
  }

  // UTC is good enough for a dev seed.
  const today = getDateInTimezone(Date.now(), "UTC");
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const monday = addDaysToDateString(today, weekday === 0 ? -6 : 1 - weekday);
  const day = (n: number) => addDaysToDateString(monday, n);
  const personId = (n: number) => people[n % people.length]._id;

  // [person, task, first day, last day, total minutes]; day 0 is Monday.
  const pieces: [number, number, number, number, number | null][] = [
    [0, 0, 0, 2, 720], // Mon to Wed, 4 hours a day...
    [0, 1, 1, 1, 360], // ...and 6 more on Tuesday: overbooked
    [0, 2, 3, 3, null], // nobody said how long yet
    [0, 0, 7, 8, 480], // the first task goes on next week
    [1, 3, 0, 1, 600],
    [1, 3, 7, 7, 240],
    [2, 4, 0, 3, 1200],
    [2, 5, 3, 3, 120],
    [3, 6, 0, 1, 540],
  ];
  for (const [person, task, from, to, minutes] of pieces) {
    await addPiece(ctx, auth, {
      taskId: tasks[task % tasks.length]._id,
      userId: personId(person),
      startDate: day(from),
      endDate: day(to),
      minutes,
    });
  }

  await addTimeOff(ctx, auth, { userId: null, kind: "holiday", name: "Company day", startDate: day(4), endDate: day(4) });
  await addTimeOff(ctx, auth, { userId: personId(1), kind: "vacation", startDate: day(2), endDate: day(4) });
  await addTimeOff(ctx, auth, { userId: personId(3), kind: "sick", startDate: day(3), endDate: day(3) });

  return { orgId, wiped, created: pieces.length, timeOff: 3, weekStart: monday };
}
