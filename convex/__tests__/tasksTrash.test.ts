// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRASH_MS } from "../../lib/docs/trash";
import { api, internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import schema from "../schema";
import { ORG_ID, addEntry, asAdmin, asMember, commit } from "./helpers/billingWorld";
import { first, mailWorld, rows, saveEmails, work, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.ts");

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2027-01-10T09:00:00Z") }));
afterEach(() => void vi.useRealTimers());

const settle = (w: MailWorld) => w.t.finishAllScheduledFunctions(vi.runAllTimers);
const bin = api.tasks.trash;
const listed = async (as: ReturnType<typeof asAdmin>, find = "") => (await as.query(api.trash.list, { find, limit: 50 })).rows;
const open = (as: ReturnType<typeof asAdmin>, taskId: Id<"tasks">) => as.query(api.tasks.queries.getDetail, { taskId });

const OF_TASK = ["tasks", "taskAssignees", "taskLabels", "taskIdentifierAliases", "taskExternalRefs", "taskUserState", "timeEntries", "planSegments", "notifications", "comments", "attachments", "activityLog", "docTasks"] as const satisfies readonly TableNames[];
/** Every row of the task, by table, without what a restore has to change. */
async function rowsOf(w: MailWorld, ids: Id<"tasks">[]) {
  const of = (row: Record<string, unknown>) => ids.some((id) => row._id === id || row.taskId === id);
  const all = await Promise.all(OF_TASK.map(async (table) => [table, ((await rows(w, table)) as Record<string, unknown>[]).filter(of)] as const));
  return Object.fromEntries(all.map(([table, found]) => [table, found.map((row): Record<string, unknown> => ({ ...row, updatedAt: 0, lastActivity: null }))]));
}

/** SHOP-1 with a sub-task, time on both, a comment, a planned bar, a thread and an outside id. */
async function withTask() {
  const w = await mailWorld(convexTest(schema, modules));
  const as = asAdmin(w);
  const sub = await as.mutation(api.tasks.create, { parentTaskId: w.menu, title: "Icons" });
  await addEntry(w, { projectId: w.shop, taskId: w.menu }, "2027-01-08", 60);
  await addEntry(w, { projectId: w.shop, taskId: sub }, "2027-01-08", 15);
  await w.t.run(async (ctx) => {
    for (const [id, minutes] of [[w.menu, 60], [sub, 15]] as const) await ctx.db.patch(id, { trackedMinutes: minutes });
  });
  await as.mutation(api.comments.create, { taskId: w.menu, content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] } });
  await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", externalRefs: ["linear:1"] }] });
  const { thread } = await saveEmails(w.admin, first({ tasks: [work()] }));
  await settle(w);
  return { ...w, sub, docId: thread.docId };
}

describe("tasks in Trash", () => {
  it("is nowhere but in Trash, and comes back whole", async () => {
    const w = await withTask();
    const as = asAdmin(w);
    const before = await rowsOf(w, [w.menu, w.sub]);
    expect(await as.query(bin.impact, { taskId: w.menu })).toMatchObject({ subtasks: 1, minutes: 75, settledMinutes: 0 });
    await as.mutation(bin.trash, { taskId: w.menu });

    expect([await open(as, w.menu), await open(as, w.sub)]).toEqual([null, null]);
    for (const table of ["tasks", "timeEntries", "taskAssignees", "taskUserState", "notifications", "taskExternalRefs"] as const) {
      expect((await rows(w, table)).filter((row) => row.orgId === ORG_ID && [w.menu, w.sub].includes(("taskId" in row ? row.taskId : row._id) as Id<"tasks">)), table).toEqual([]);
    }
    expect((await w.admin.query(api.mcp.fetch.records, { refs: ["SHOP-1"], include: [], now: Date.now() })).results).toMatchObject([{ ok: false }]);
    // Who read the thread only through the task does not any more; the thread itself stays.
    expect(await as.query(api.docs.pages.get, { docId: w.docId })).not.toBeNull();

    expect(await listed(as)).toMatchObject([{ kind: "task", _id: w.menu, key: "SHOP-1", title: "The menu", place: "Acme", subtasks: 1, minutes: 75, deletedBy: "Adam" }]);
    expect(await listed(as, "shop-1")).toHaveLength(1);
    expect(await listed(asMember(w))).toEqual([]);

    await as.mutation(bin.restore, { taskId: w.menu });
    const after = await rowsOf(w, [w.menu, w.sub]);
    const { activityLog: log, ...kept } = before;
    expect(after).toMatchObject(kept);
    expect(after.activityLog.map(({ type }) => type)).toEqual([...log.map(({ type }) => type), "task_deleted", "task_restored"]);
    expect(await listed(as)).toEqual([]);
  });

  it("only admins delete, restore and delete forever", async () => {
    const w = await withTask();
    await expect(asMember(w).mutation(bin.trash, { taskId: w.menu })).rejects.toThrow("Only admins can delete tasks");
    await asAdmin(w).mutation(bin.trash, { taskId: w.menu });
    for (const call of [bin.restore, bin.erase]) await expect(asMember(w).mutation(call, { taskId: w.menu })).rejects.toThrow("Admin access required");
    const stranger = w.t.withIdentity({ subject: "user_zoe", issuer: "https://clerk.test", org_id: "org_other", org_role: "org:admin" });
    await expect(stranger.mutation(bin.restore, { taskId: w.menu })).rejects.toThrow("Task not found");
  });

  it("with settled time, also on a sub-task, stays; a running timer is saved", async () => {
    const w = await withTask();
    const as = asAdmin(w);
    const startTimer = () => w.t.run(async (ctx) => await ctx.db.patch(w.memberId, { timerTaskId: w.sub, timerStatus: "running", timerStartedAt: Date.now() - 30 * 60_000, timerAccumulatedMs: 0 }));
    await startTimer();
    await expect(async () => {
      await as.mutation(bin.trash, { taskId: w.menu });
    }).rejects.toThrow("Mia has a timer running");
    await w.t.run(async (ctx) => await ctx.db.insert("userRates", { orgId: ORG_ID, userId: w.memberId, currency: "EUR", costRate: 20, createdAt: 1, updatedAt: 1 }));
    await as.mutation(bin.trash, { taskId: w.menu });
    expect(await listed(as)).toMatchObject([{ minutes: 105 }]);
    expect((await w.t.run(async (ctx) => await ctx.db.get(w.memberId)))!.timerTaskId).toBeUndefined();
    await as.mutation(bin.restore, { taskId: w.menu });

    await addEntry(w, { projectId: w.shop, taskId: w.sub }, "2026-12-10", 30);
    await w.t.run(async (ctx) => await ctx.db.patch(w.shop, { startDate: "2026-12-01", overageRate: 50 }));
    await commit(w, { projectId: w.shop, taskId: w.sub }, "2026-12-01");
    expect(await as.query(bin.impact, { taskId: w.menu })).toMatchObject({ settledMinutes: 30 });
    for (const taskId of [w.menu, w.sub]) await expect(as.mutation(bin.trash, { taskId })).rejects.toThrow("Archive it instead");
  });

  it("a sub-task goes alone; its parent deleted after it has to come back first", async () => {
    const w = await withTask();
    const as = asAdmin(w);
    await as.mutation(bin.trash, { taskId: w.sub });
    expect(await open(as, w.menu)).toMatchObject({ subtaskCount: 0 });
    vi.advanceTimersByTime(1000);
    await as.mutation(bin.trash, { taskId: w.menu });
    expect(await listed(as)).toMatchObject([{ _id: w.menu, subtasks: 0, minutes: 60 }, { _id: w.sub, minutes: 15 }]);
    await expect(as.mutation(bin.restore, { taskId: w.sub })).rejects.toThrow("SHOP-1, is in Trash too");
    await as.mutation(bin.restore, { taskId: w.menu });
    expect(await open(as, w.sub)).toBeNull();
    await as.mutation(bin.restore, { taskId: w.sub });
    expect(await open(as, w.menu)).toMatchObject({ subtaskCount: 1 });

    // With the parent gone for good, it is still there, and becomes a task of its own.
    await as.mutation(bin.trash, { taskId: w.sub });
    await as.mutation(bin.trash, { taskId: w.menu });
    await as.mutation(bin.erase, { taskId: w.menu });
    await as.mutation(bin.restore, { taskId: w.sub });
    expect(await open(as, w.sub)).toMatchObject({ parentTaskId: null, trackedMinutes: 15 });
  });

  it("an agent that names a task and its time in one call gets both done", async () => {
    const w = await withTask();
    const entry = (await rows(w, "timeEntries")).find(({ taskId }) => taskId === w.menu)!;
    const { items } = await w.admin.mutation(api.mcp.write.remove, { refs: ["SHOP-1", entry._id] });
    expect(items.map(({ action }) => action)).toEqual(["archived", "already_archived"]);
  });

  it("gives way to what was made meanwhile: a new project code, an outside id, a removed label", async () => {
    const w = await withTask();
    const as = asAdmin(w);
    const labelId = await as.mutation(api.labels.create, { name: "Rush", color: "red" });
    await as.mutation(api.tasks.update, { id: w.menu, labelIds: [labelId] });
    await w.t.run(async (ctx) => await ctx.db.patch(w.menu, { number: 1, numberScope: { kind: "project", projectId: w.shop } }));
    await as.mutation(bin.trash, { taskId: w.menu });
    await as.mutation(api.labels.remove, { id: labelId });
    await as.mutation(api.projects.update, { id: w.shop, code: "STORE" });
    await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ title: "Menu again", project: "STORE", externalRefs: ["linear:1"] }] });
    await settle(w);

    await as.mutation(bin.restore, { taskId: w.menu });
    expect(await open(as, w.menu)).toMatchObject({ identifier: "STORE-1", labelIds: [] });
    const refs = (await rows(w, "taskExternalRefs")).filter(({ ref }) => ref === "linear:1");
    expect(refs).toHaveLength(1);
    expect(refs[0].taskId).not.toBe(w.menu);
  });

  it("an email whose task was deleted can become a new one", async () => {
    const w = await withTask();
    await asAdmin(w).mutation(bin.trash, { taskId: w.menu });
    const again = await saveEmails(w.admin, first({ tasks: [{ title: "The menu, again", email: "#1", effect: "work" } as never] }));
    expect(again.tasks).toMatchObject([{ created: true }]);
  });

  it("is emptied after 30 days, and leaves only who deleted it", async () => {
    const w = await withTask();
    const as = asAdmin(w);
    await as.mutation(bin.trash, { taskId: w.menu });
    vi.setSystemTime(Date.now() + TRASH_MS - 1000);
    await w.t.mutation(internal.tasks.trash.eraseOld, {});
    expect(await listed(as)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1000);
    await w.t.mutation(internal.tasks.trash.eraseOld, {});
    await settle(w);
    const { activityLog, docTasks: links, ...left } = await rowsOf(w, [w.menu, w.sub]);
    expect(Object.values(left).flat()).toEqual([]);
    expect(activityLog).toMatchObject([{ type: "task_deleted", metadata: { title: "The menu", subtaskCount: 1, deletedTimeEntries: 2 } }]);
    // The line of a page that says a task was made of it stays.
    expect(links.length).toBeLessThanOrEqual(1);
  });

  it("a project whose tasks are all in Trash can be deleted in the app, and they go along; an agent is refused", async () => {
    const w = await mailWorld(convexTest(schema, modules));
    const as = asAdmin(w);
    await addEntry(w, { projectId: w.farm, taskId: w.barn }, "2027-01-08", 60);
    await expect(as.mutation(api.projects.remove, { id: w.farm })).rejects.toThrow();
    await as.mutation(bin.trash, { taskId: w.barn });
    await expect(w.admin.mutation(api.mcp.write.remove, { refs: ["FARM"] })).rejects.toThrow("An admin can delete it in the app");
    await as.mutation(api.projects.remove, { id: w.farm });
    await settle(w);
    expect((await rows(w, "tasks")).filter(({ _id }) => _id === w.barn)).toEqual([]);
    expect(await rows(w, "timeEntries")).toEqual([]);
  });
});
