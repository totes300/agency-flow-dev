// @vitest-environment edge-runtime
//
// Convex allows 4,096 index ranges per call. Handing out the biggest selection
// (BULK_TODAY_MAX, docs/prd-today.md) assigns and marks every task in one call.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { BULK_TODAY_MAX } from "../tasks/today";
import { putOnTodayForAuth, takeOffTodayForAuth, undoPutOnForAuth } from "../tasks/todayWrites";
import { countingCtx } from "./helpers/countingCtx";
import { nov, ORG, planWorld } from "./helpers/planWorld";
import { taskRow } from "./helpers/taskFixtures";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

describe("the biggest hand-out", () => {
  it("putting on, its undo and taking off stay within one call", async () => {
    const t = convexTest(schema, modules);
    const w = await planWorld(t);
    const { ids, auth } = await t.run(async (ctx) => {
      const ids: Id<"tasks">[] = [];
      for (let i = 0; i < BULK_TODAY_MAX; i++) {
        ids.push(await ctx.db.insert("tasks", taskRow({ orgId: ORG, title: `Task ${i}`, statusId: w.status, statusCategory: "unstarted", createdBy: w.admin })));
      }
      const user = (await ctx.db.get(w.admin))!;
      const auth = { orgId: ORG, userId: w.admin, isAdmin: true, user } as unknown as AuthContext;
      return { ids, auth };
    });
    const counts = await t.run(async (raw) => {
      const put = countingCtx(raw);
      const marks: Id<"planSegments">[] = [];
      for (const id of ids) {
        const r = await putOnTodayForAuth(put.ctx, auth, id, nov(4), w.alice);
        if (!r.ok || !r.mark) throw new Error("not put on");
        marks.push(r.mark);
      }
      const off = countingCtx(raw);
      for (const id of ids) await takeOffTodayForAuth(off.ctx, auth, id, nov(4), w.alice);
      const undo = countingCtx(raw);
      await undoPutOnForAuth(undo.ctx, auth, w.alice, { marks, assigned: ids });
      return { put: put.ranges(), off: off.ranges(), undo: undo.ranges() };
    });
    // Measured 2026-12-26 for 50 tasks: putting on 1,250, its undo 850, taking off 150. A project, sub-tasks and other assignees add a few each.
    expect(Math.max(counts.put, counts.off, counts.undo)).toBeLessThan(3_000);
  }, 30_000);
});
