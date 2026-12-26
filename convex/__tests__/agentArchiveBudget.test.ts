// @vitest-environment edge-runtime
// Archiving many tasks at once reads one range per task for the runs of agents
// (Convex allows 4,096 per call; convex-test does not enforce it).
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import type { Id } from "../_generated/dataModel";
import { taskArchived } from "../agents/runs";
import { countingCtx } from "./helpers/countingCtx";
import { statusRow, taskRow } from "./helpers/taskFixtures";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");

it("one range per task without runs", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const { ctx: counted, ranges } = countingCtx(ctx as never);
    const now = Date.now();
    const user = await ctx.db.insert("users", { name: "Ada", externalId: "ada", createdAt: now, updatedAt: now });
    const statusId = await ctx.db.insert("statuses", statusRow({ orgId: "org_archive", createdBy: user }));
    const tasks: Id<"tasks">[] = [];
    for (let i = 0; i < 20; i++) tasks.push(await ctx.db.insert("tasks", taskRow({ orgId: "org_archive", title: `Task ${i}`, statusId, createdBy: user })));
    for (const id of tasks) await taskArchived(counted, id);
    expect(ranges()).toBe(20);
  });
});
