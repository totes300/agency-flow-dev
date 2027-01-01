/// <reference types="vite/client" />
// @vitest-environment node
//
// Text to task (docs/prd-docs.md §4): what a page's lines make, who sees what
// of them, and that Undo takes back only fresh, unused tasks.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");

type As = ReturnType<BillingWorld["t"]["withIdentity"]>;

async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId } = await addProject(w, { teamMembers: [w.memberId] });
  const docId = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "project", projectId }, title: "Design review" });
  const internal = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Internal" });
  return { ...w, projectId, docId, internal };
}

const line = (title: string, extra: { parent?: number | Id<"tasks">; assigneeIds?: Id<"users">[]; dueDate?: string; quote?: string } = {}) => ({
  title,
  assigneeIds: [],
  ...extra,
});
const show = (as: As, docId: Id<"docs">, taskIds: string[]) => as.query(api.docs.tasks.lines, { docId, taskIds });

describe("making tasks from lines", () => {
  it("fills in project, person and date, and makes indented lines sub-tasks of one parent", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const ids = await admin.mutation(api.docs.tasks.create, {
      docId: w.docId,
      known: [],
      lines: [
        line("Prepare the shoot", { assigneeIds: [w.memberId], dueDate: "2027-01-05" }),
        line("Send the plan", { parent: 0 }),
        line("Deeper still", { parent: 1 }),
        line("Something else"),
      ],
    });
    const rows = await show(admin, w.docId, ids);
    expect(rows[0].task).toMatchObject({ title: "Prepare the shoot", projectId: w.projectId, assigneeIds: [w.memberId], dueDate: "2027-01-05", parentTaskId: null });
    expect(rows.map((r) => r.task?.parentTaskId)).toEqual([null, ids[0], ids[0], null]);
    expect(rows[3].task?.assigneeIds).toEqual([]);
    const more = await admin.mutation(api.docs.tasks.create, { docId: w.docId, known: ids, lines: [line("Under a task", { parent: ids[1] })] });
    expect((await show(admin, w.docId, more))[0].task?.parentTaskId).toBe(ids[0]);
    const [free] = await admin.mutation(api.docs.tasks.create, { docId: w.internal, known: [], lines: [line("No project")] });
    expect((await show(admin, w.internal, [free]))[0].task?.projectId).toBeNull();
  });

  it("two people on the same line make one task; the same words on another line make another", async () => {
    const w = await world();
    const run = (as: As, known: string[]) => as.mutation(api.docs.tasks.create, { docId: w.docId, known, lines: [line("Call Laura", { assigneeIds: [w.memberId] })] });
    const [a] = await run(asAdmin(w), []);
    const [b] = await run(asMember(w), []);
    expect(b).toBe(a);
    const [c] = await run(asAdmin(w), [a]);
    expect(c).not.toBe(a);
  });

  it("is all or nothing, and only for people who can open the page", async () => {
    const w = await world();
    const before = await w.t.run((ctx) => ctx.db.query("tasks").collect());
    await expect(
      asAdmin(w).mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("fine"), line("bad", { dueDate: "soon" })] }),
    ).rejects.toThrow();
    await w.t.run((ctx) => ctx.db.patch(w.projectId, { teamMembers: [] }));
    await expect(asMember(w).mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("x")] })).rejects.toThrow("not found");
    await w.t.run((ctx) => ctx.db.insert("users", { name: "Other", externalId: "user_other", createdAt: 1, updatedAt: 1 }));
    const other = w.t.withIdentity({ subject: "user_other", tokenIdentifier: "test|user_other", org_id: "org_other", org_role: "org:admin" } as never);
    await expect(other.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("x")] })).rejects.toThrow("not found");
    expect((await w.t.run((ctx) => ctx.db.query("tasks").collect())).length).toBe(before.length);
  });
});

describe("what a line shows", () => {
  it("someone who may not see the task gets its key only; an archived or deleted one its words", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const [secret, old] = await admin.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("Raise the price"), line("Old one")] });
    const [seen] = await show(asMember(w), w.docId, [secret]);
    expect(seen).toMatchObject({ task: null, gone: false, words: null });
    expect(seen.key).toBeTruthy();
    expect(JSON.stringify(seen)).not.toContain("price");
    await admin.mutation(api.tasks.archive, { id: old });
    expect((await show(admin, w.docId, [old]))[0]).toMatchObject({ gone: true, words: "Old one" });
    await admin.mutation(api.tasks.trash.trash, { taskId: old });
    expect((await show(admin, w.docId, [old]))[0]).toMatchObject({ gone: true, words: "Old one", key: null });
    expect(await show(admin, w.docId, ["nonsense"])).toMatchObject([{ key: null, gone: true, words: null }]);
  });

  it("“From” leads back to the page, but not for someone who may not open it", async () => {
    const w = await world();
    const mine = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "private" }, title: "My notes" });
    const [taskId] = await asAdmin(w).mutation(api.docs.tasks.create, { docId: mine, known: [], lines: [line("Do it", { assigneeIds: [w.memberId], quote: "we should do it" })] });
    expect(await asAdmin(w).query(api.docs.tasks.sourceOf, { taskId })).toMatchObject({ title: "My notes", quote: "we should do it" });
    expect(await asMember(w).query(api.docs.tasks.sourceOf, { taskId })).toBeNull();
  });

  it("words from a page's private time stay with its author after it is opened to others", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const docId = await admin.mutation(api.docs.pages.create, { place: { kind: "private" }, title: "My notes" });
    const [taskId] = await admin.mutation(api.docs.tasks.create, {
      docId, known: [], lines: [line("Call the client", { quote: "they pay too little", assigneeIds: [w.memberId] })],
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await admin.mutation(api.docs.pages.move, { docId, place: { kind: "company" }, confirmWider: true });
    expect(await asMember(w).query(api.docs.tasks.sourceOf, { taskId })).toMatchObject({ title: "My notes", quote: null });
    expect(await admin.query(api.docs.tasks.sourceOf, { taskId })).toMatchObject({ quote: "they pay too little" });
  });
});

describe("Undo", () => {
  it("takes back exactly the tasks just made, also for a member, and twice is fine", async () => {
    const w = await world();
    const member = asMember(w);
    const count = () => w.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length);
    const before = await count();
    const ids = await member.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("a"), line("b", { parent: 0 }), line("c")] });
    const undo = () => member.mutation(api.docs.tasks.undoCreate, { docId: w.docId, taskIds: ids.slice(0, 2) });
    await undo();
    await undo();
    expect(await count()).toBe(before + 1);
    expect((await w.t.run((ctx) => ctx.db.query("docTasks").collect())).map((r) => r.taskId)).toEqual([ids[2]]);
  });

  it("refuses tasks of someone else, tasks not from here, and tasks in use, and then removes none", async () => {
    const w = await world();
    const member = asMember(w);
    const admin = asAdmin(w);
    const undo = (as: As, taskIds: Id<"tasks">[]) => as.mutation(api.docs.tasks.undoCreate, { docId: w.docId, taskIds });
    const [others] = await admin.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("x", { assigneeIds: [w.memberId] })] });
    await expect(undo(member, [others])).rejects.toThrow("not made here");
    const elsewhere = await w.t.run(async (ctx) => (await ctx.db.query("tasks").first())!._id);
    await expect(undo(admin, [elsewhere])).rejects.toThrow("not made here");
    const [a, b] = await member.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("a"), line("b")] });
    await w.t.run((ctx) => ctx.db.insert("comments", { orgId: ORG_ID, taskId: b, userId: w.userId, content: { type: "doc" }, createdAt: Date.now(), updatedAt: Date.now() }));
    await expect(undo(member, [a, b])).rejects.toThrow("in use");
    // The maker's own quick change is no reason to keep it, somebody else's is.
    const [c, d] = await member.mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines: [line("c", { assigneeIds: [w.memberId] }), line("d")] });
    await member.mutation(api.tasks.update, { id: c, dueDate: "2027-01-05" });
    await admin.mutation(api.tasks.update, { id: d, title: "d, better" });
    await expect(undo(member, [d])).rejects.toThrow("in use");
    await undo(member, [c]);
    expect(await w.t.run((ctx) => ctx.db.get(a))).not.toBeNull();
  });
});
