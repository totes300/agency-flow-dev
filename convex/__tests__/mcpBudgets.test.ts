// @vitest-environment edge-runtime
//
// MCP read budgets (docs/prd-mcp.md Known limits): Convex allows 4,096 index
// ranges per function call — every `db.get` and every `db.query(...)` chain
// is one. These tests count the ranges the two paths the review found
// closest to the limit use, on fixtures sized like the formulas in the PRD,
// and pin them with ~30 % headroom so a regression is caught here, not in
// production:
//   CVX-2  `delete` of 25 tasks clears timers through the users
//          `by_timerTaskId` index: O(affected tasks), not O(org members)
//   CVX-4  a member's task search trusts the rows its own edge index proved
//          readable instead of re-checking every edge
//   S1     a full-text task search reads one search range for tasks, one
//          for attachment text and ~3 per attachment hit (≤ 100)
//   W2     a 25-item `save_tasks` with a webhook endpoint adds one
//          `webhookEndpoints` range per activity row, nothing more
//          (docs/prd-agent-first-backlog.md §5.4)
//   ST     sub-tasks (docs/prd-subtasks.md §2): a breakdown and a batch of
//          moves of 25 items with their parent lines, a search page of 100
//          parents with 25 next steps, a changes page naming both ends
//   PL     the Planner (docs/prd-planner-v3.md §6): two months of a team of 50
//          with 1,000 open tasks, and writes that touch everybody's days
// The counter wraps `ctx.db` inside `t.run`, so the numbers are exactly what
// the shared cores (convex/lib/mcpDelete.ts, convex/tasks/lookup.ts,
// convex/lib/mcpSaveTasks.ts) read.

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { McpAuthContext } from "../lib/mcpAuth";
import { deleteRecords } from "../lib/mcpDelete";
import { findTaskDocsForAuth } from "../tasks/lookup";
import { saveTasks, type SaveTaskItem } from "../lib/mcpSaveTasks";
import { ATTACHMENT_HIT_CAP, searchTasks } from "../lib/mcpSearch";
import { listChanges } from "../lib/mcpChanges";
import { readPlan } from "../lib/mcpPlan";
import { savePlan } from "../lib/mcpSavePlan";
import { saveTimeOff } from "../lib/mcpSaveTimeOff";
import { addDaysToDateString } from "../lib/todayPlan";
import { NEXT_STEP_SHOWN_CAP, PLAN_HOURS_DAYS_MAX, PLAN_HOURS_PEOPLE_MAX, PLAN_TASK_ROWS_MAX } from "../../lib/mcp/limits";
import { countingCtx } from "./helpers/countingCtx";
import { statusRow, taskRow } from "./helpers/taskFixtures";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_budget";

const createT = () => convexTest(schema, modules);

// ─── Fixtures ────────────────────────────────────────────────────────────────

const MEMBERS = 50;
const DELETED_TASKS = 25;
const PARENTS = 600;
const SAVED_TASKS = 25;
const BUDGET_FULL_TEXT = 270;
const SUBTASKS_PER_PARENT = 2;

type Fixture = {
  admin: Id<"users">;
  alice: Id<"users">;
  statusId: Id<"statuses">;
};

/** An org with an admin, `alice` and `MEMBERS - 2` other members, one status. */
async function setupOrg(ctx: MutationCtx): Promise<Fixture> {
  const now = Date.now();
  const mkMember = async (name: string, externalId: string, role: "admin" | "member") => {
    const userId = await ctx.db.insert("users", { name, externalId, createdAt: now, updatedAt: now });
    await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: externalId, userId, role, joinedAt: now });
    return userId;
  };
  const admin = await mkMember("Admin", "clerk_admin", "admin");
  const alice = await mkMember("Alice", "clerk_alice", "member");
  for (let i = 2; i < MEMBERS; i += 1) await mkMember(`Member ${i}`, `clerk_member_${i}`, "member");
  const statusId = await ctx.db.insert(
    "statuses",
    statusRow({ orgId: ORG, createdBy: admin, name: "In progress", category: "started", isDefault: true }),
  );
  return { admin, alice, statusId };
}

async function adminAuth(ctx: MutationCtx, f: Fixture): Promise<McpAuthContext> {
  return { userId: f.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(f.admin))!, clientId: "client_claude" };
}

async function memberAuth(ctx: MutationCtx, f: Fixture): Promise<McpAuthContext> {
  return { userId: f.alice, orgId: ORG, orgRole: "member", isAdmin: false, user: (await ctx.db.get(f.alice))!, clientId: "client_claude" };
}

// ─── Budgets ─────────────────────────────────────────────────────────────────

describe("MCP read budgets", () => {
  it(`delete of ${DELETED_TASKS} tasks in an org of ${MEMBERS} members stays O(affected tasks) in ranges`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    const taskIds = await t.run(async (ctx) => {
      const now = Date.now();
      const ids: Id<"tasks">[] = [];
      for (let i = 0; i < DELETED_TASKS; i += 1) {
        ids.push(
          await ctx.db.insert(
            "tasks",
            taskRow({ orgId: ORG, title: `Doomed ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started", createdAt: now }),
          ),
        );
      }
      // One member's timer runs on a task of the batch: the delete must clear it.
      await ctx.db.patch(f.alice, { timerTaskId: ids[3], timerStartedAt: now, timerAccumulatedMs: 0, timerStatus: "running" });
      return ids;
    });

    const { ranges, result } = await t.run(async (raw) => {
      const auth = await adminAuth(raw, f);
      const { ctx, ranges } = countingCtx(raw);
      const result = await deleteRecords(ctx, auth, taskIds, { deleteTimeEntries: false });
      return { ranges: ranges(), result };
    });

    expect(result.items).toHaveLength(DELETED_TASKS);
    expect(result.items.every((i) => i.action === "deleted")).toBe(true);
    const left = await t.run(async (ctx) => ({
      tasks: await ctx.db.query("tasks").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect(),
      alice: (await ctx.db.get(f.alice))!,
    }));
    expect(left.tasks).toHaveLength(0);
    expect(left.alice.timerTaskId).toBeUndefined();
    expect(left.alice.timerStatus).toBeUndefined();

    // Measured 2026-10-25: 1,850 before CVX-2 = 25 × (23 + 1 + 50): per task
    // ~23 ranges for the ref and the cascade, plus one orgMembers range and
    // one user get per member. 600 after = 25 × 24: the member term is gone,
    // replaced by one `by_timerTaskId` range per deleted task. Planner v3 adds
    // two per task, its sub-tasks and its bars, for the hours in the result.
    // Project start adds one, the page of a sitemap it was made for.
    expect(ranges).toBeLessThan(875);
  });

  it(`a member's task search over ${PARENTS} assigned parents with ${SUBTASKS_PER_PARENT} sub-tasks each re-checks no edge`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < PARENTS; i += 1) {
        const parent = await ctx.db.insert(
          "tasks",
          taskRow({
            orgId: ORG, title: `Checklist ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started",
            assigneeIds: [f.alice], subtaskCount: SUBTASKS_PER_PARENT, createdAt: now,
          }),
        );
        await ctx.db.insert("taskAssignees", { orgId: ORG, taskId: parent, userId: f.alice, assignedAt: now, assignedBy: f.admin });
        for (let j = 0; j < SUBTASKS_PER_PARENT; j += 1) {
          await ctx.db.insert(
            "tasks",
            taskRow({
              orgId: ORG, title: `Step ${i}.${j}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started",
              parentTaskId: parent, createdAt: now,
            }),
          );
        }
      }
    });

    const { ranges, matched } = await t.run(async (raw) => {
      const auth = await memberAuth(raw, f);
      const { ctx, ranges } = countingCtx(raw);
      const found = await findTaskDocsForAuth(ctx, auth, {});
      return { ranges: ranges(), matched: found.matched };
    });

    expect(matched).toHaveLength(PARENTS * (1 + SUBTASKS_PER_PARENT));
    const parents = matched.filter((task: Doc<"tasks">) => task.parentTaskId === undefined);
    expect(parents).toHaveLength(PARENTS);

    // Measured 2026-10-25: 3,001 before CVX-4 = 1 edge range + 600 parent gets
    // + 600 sub-task ranges + 1,800 redundant edge re-checks (one per parent,
    // one per sub-task). 1,201 after = 1 + 600 + 600: one get per assigned
    // task and one range per parent, nothing re-checked.
    expect(ranges).toBeLessThan(1600);
  });
  it(`a ${SAVED_TASKS}-item save_tasks with a webhook endpoint adds one range per activity row`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("statuses", statusRow({ orgId: ORG, createdBy: f.admin, name: "Backlog", category: "backlog", isDefault: false }));
      await ctx.db.insert("webhookEndpoints", {
        orgId: ORG, url: "https://agent.example.com/hook", secret: "s".repeat(43), secretHint: "ssss",
        excludeClientIds: [], enabled: true, createdBy: f.admin, createdAt: now, updatedAt: now,
      });
    });
    const result = await t.run(async (raw) => {
      const auth = await adminAuth(raw, f);
      const { ctx, ranges, rangesOf } = countingCtx(raw);
      const items = Array.from({ length: SAVED_TASKS }, (_, i) => ({ title: `Saved ${i}`, assignees: ["me"] }));
      await saveTasks(ctx, auth, items, Date.now());
      const events = (await raw.db.query("activityLog").withIndex("by_org", (q) => q.eq("orgId", ORG)).collect()).length;
      const deliveries = (await raw.db.query("webhookDeliveries").collect()).length;
      return { ranges: ranges(), webhookRanges: rangesOf("webhookEndpoints"), events, deliveries };
    });
    expect(result.deliveries).toBe(result.events);
    expect(result.webhookRanges).toBe(result.events);
    // Measured 2026-10-25: 300 ranges for 25 tasks (25 activity rows), of
    // which 25 are the webhook endpoint reads. 327 on 2026-12-25: the result
    // shows each created task's status and assignees.
    expect(result.ranges).toBeLessThan(390);
  });

  it(`${SAVED_TASKS}-item save_tasks calls that create and move sub-tasks stay bounded with their parent lines`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("statuses", statusRow({ orgId: ORG, createdBy: f.admin, name: "Backlog", category: "backlog", isDefault: true }));
    });
    const run = (items: SaveTaskItem[]) =>
      t.run(async (raw) => {
        const auth = await adminAuth(raw, f);
        const { ctx, ranges } = countingCtx(raw);
        const result = await saveTasks(ctx, auth, items, now);
        return { result, ranges: ranges() };
      });

    const breakdown = await run([
      { title: "Card", assignees: ["me"] },
      ...Array.from({ length: SAVED_TASKS - 1 }, (_, i) => ({ parent: "#1", title: `Step ${i}` })),
    ]);
    expect(breakdown.result.parents).toMatchObject([{ done: 0, total: SAVED_TASKS - 1 }]);

    // The most parent lines: every item moves a step from its own parent to its own new one.
    const steps: string[] = [];
    const targets: string[] = [];
    for (let i = 0; i < SAVED_TASKS; i += 1) {
      const { result } = await run([{ title: `From ${i}` }, { parent: "#1", title: `Moving ${i}` }, { parent: "#1", title: "Stays" }, { title: `To ${i}` }]);
      steps.push(result.items[1].identifier);
      targets.push(result.items[3].identifier);
    }
    const moves = await run(steps.map((ref, i) => ({ ref, parent: targets[i] })));
    expect(moves.result.parents).toHaveLength(2 * SAVED_TASKS);

    // Measured 2026-12-25: 571 ranges for the breakdown, 1,051 for 25 moves with 50 parent lines.
    expect(breakdown.ranges).toBeLessThan(740);
    expect(moves.ranges).toBeLessThan(1370);
  });

  it(`a search page of 100 parents reads ${NEXT_STEP_SHOWN_CAP} next steps; a changes page names both ends within budget`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i += 1) {
        const parent = await ctx.db.insert(
          "tasks",
          { ...taskRow({ orgId: ORG, title: `Card ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started", assigneeIds: [f.alice], subtaskCount: 1, createdAt: now }), searchText: `Card ${i}` },
        );
        await ctx.db.insert("taskAssignees", { orgId: ORG, taskId: parent, userId: f.alice, assignedAt: now, assignedBy: f.admin });
        const step = await ctx.db.insert(
          "tasks",
          { ...taskRow({ orgId: ORG, title: `Step ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started", parentTaskId: parent, assigneeIds: [f.alice], createdAt: now }), searchText: `Step ${i}` },
        );
        await ctx.db.insert("activityLog", { orgId: ORG, taskId: parent, userId: f.admin, type: "subtask_created", metadata: { subtaskId: step, title: `Step ${i}` }, createdAt: now });
      }
    });
    const search = await t.run(async (raw) => {
      const auth = await adminAuth(raw, f);
      const { ctx, ranges } = countingCtx(raw);
      // Parents only: the steps have no counters and would fill half of the page.
      const page = await searchTasks(ctx, auth, { offset: 0, limit: 100, query: "Card", due: {}, updated: {}, now });
      return { page, ranges: ranges() };
    });
    expect(search.page.rows).toHaveLength(100);
    expect(search.page.rows.filter((r) => r.subtasks?.next)).toHaveLength(NEXT_STEP_SHOWN_CAP);
    expect(search.page.nextStepsCut).toBe(true);

    const feed = await t.run(async (raw) => {
      const auth = await memberAuth(raw, f);
      const { ctx, ranges } = countingCtx(raw);
      const page = await listChanges(ctx, auth, { excludeSelf: false, includeText: true, limit: 100, now: now + 60_000 });
      return { page, ranges: ranges() };
    });
    expect(feed.page.changes).toHaveLength(100);
    expect(feed.page.changes.every((c) => "subtask" in c)).toBe(true);

    // Measured 2026-12-25: 55 ranges for the search (25 are the next steps), 504 for
    // a member's changes page (per change the parent, its sub-task and their edge checks).
    expect(search.ranges).toBeLessThan(72);
    expect(feed.ranges).toBeLessThan(655);
  });

  it(`a full-text task search with ${ATTACHMENT_HIT_CAP} matching files stays bounded`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < ATTACHMENT_HIT_CAP + 10; i += 1) {
        const taskId = await ctx.db.insert(
          "tasks",
          { ...taskRow({ orgId: ORG, title: `Brief ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started", createdAt: now }), searchText: `Brief ${i}` },
        );
        const fileId = await ctx.storage.store(new Blob(["x"]));
        await ctx.db.insert("attachments", { taskId, orgId: ORG, userId: f.admin, fileId, fileName: `${i}.pdf`, fileSize: 1, mimeType: "application/pdf", createdAt: now });
        await ctx.db.insert("attachmentContents", { orgId: ORG, storageId: fileId, mimeType: "application/pdf", status: "done", text: "pangolin terms", attempts: 1, createdAt: now });
      }
    });
    const { ranges, result } = await t.run(async (raw) => {
      const auth = await adminAuth(raw, f);
      const { ctx, ranges } = countingCtx(raw);
      const result = await searchTasks(ctx, auth, { offset: 0, limit: 25, query: "pangolin", status: "any", due: {}, updated: {}, now: Date.now() });
      return { ranges: ranges(), result };
    });
    // Worst case: every hit comes through a file, so each also runs the filter pass.
    expect(result.total).toBe(ATTACHMENT_HIT_CAP);
    expect(result.incomplete).toBe(true);
    // Measured 2026-10-25: 204 ranges — two search ranges, ~2 per attachment
    // hit (its attachment row, its task) and the page's rows. ~30 % headroom.
    expect(ranges).toBeLessThan(BUDGET_FULL_TEXT);
  });

  it(`the plan of ${MEMBERS} people with 1,000 open tasks, and writes that touch all of them, stay bounded`, async () => {
    const t = createT();
    const f = await t.run(setupOrg);
    const day = (offset: number) => addDaysToDateString("2026-11-02", offset);
    const people = await t.run(async (ctx) => {
      const now = Date.UTC(2026, 10, 4);
      const users = (await ctx.db.query("orgMembers").collect()).map((m) => m.userId!);
      for (let i = 0; i < 1_000; i += 1) {
        const taskId = await ctx.db.insert(
          "tasks",
          taskRow({ orgId: ORG, title: `Task ${i}`, statusId: f.statusId, createdBy: f.admin, statusCategory: "started", createdAt: now - i, estimateMinutes: 6_000 }),
        );
        // A bar of three days each: 20 per person over the two months.
        await ctx.db.insert("planSegments", {
          orgId: ORG, taskId, userId: users[i % users.length], startDate: day(i % 58), endDate: day((i % 58) + 2), minutes: 360,
          createdAt: now, updatedAt: now, createdBy: f.admin,
        });
      }
      return users;
    });
    const measure = async <R>(run: (ctx: MutationCtx, auth: McpAuthContext) => Promise<R>) =>
      await t.run(async (raw) => {
        const auth = await adminAuth(raw, f);
        const { ctx, ranges } = countingCtx(raw);
        return { result: await run(ctx, auth), ranges: ranges() };
      });

    const plan = await measure((ctx, auth) =>
      readPlan(ctx, auth, { from: day(0), to: day(61), order: "newest", tasks: "to_plan", now: Date.UTC(2026, 10, 4) }),
    );
    expect(plan.result.people).toHaveLength(MEMBERS);
    expect(plan.result.tasks).toMatchObject({ total: 1_000, incomplete: false });
    expect(plan.result.tasks.rows).toHaveLength(PLAN_TASK_ROWS_MAX);
    // Long lists are cut per person, and say by how much.
    expect(plan.result.people.every((p) => p.bars.length === 4 && p.moreBars === 16)).toBe(true);

    // A bar for 25 different people, each over 40 days: more than one result shows.
    const [task] = await t.run((ctx) => ctx.db.query("tasks").take(1));
    const bars = await measure((ctx, auth) =>
      savePlan(ctx, auth, people.slice(0, 25).map((member) => ({ task: task._id, member, startDate: day(0), endDate: day(39), minutes: 600 }))),
    );
    expect(bars.result.hours!.people).toHaveLength(PLAN_HOURS_PEOPLE_MAX);
    expect(bars.result.hours!.morePeople).toBe(25 - PLAN_HOURS_PEOPLE_MAX);
    expect(bars.result.hours!.people.every((p) => p.days.length === PLAN_HOURS_DAYS_MAX && p.more!.days > 0)).toBe(true);

    const holiday = await measure((ctx, auth) => saveTimeOff(ctx, auth, [{ everyone: true, startDate: day(0), endDate: day(4) }]));
    expect(holiday.result.hours!.people).toHaveLength(PLAN_HOURS_PEOPLE_MAX);
    expect(holiday.result.hours!.morePeople).toBeGreaterThan(0);

    // Measured 2026-12-26: 2,109 for the plan (one read per task with a bar, one
    // range per open task for its bars), 1,837 and 458 for the writes: each of the
    // 25 people is new on the task, so each is assigned too (docs/prd-today.md).
    expect(plan.ranges).toBeLessThan(2_800);
    expect(bars.ranges).toBeLessThan(2_400);
    expect(holiday.ranges).toBeLessThan(600);
  }, 30_000);
});
