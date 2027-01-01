/// <reference types="vite/client" />
// A second task from one email (docs/plan-client-emails-build.md §4, rule 6):
// it is made only by who names every task the email has.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { ORG_ID, asAdmin } from "./helpers/billingWorld";
import { email, everything, first, mailWorld, refused, reply, rows, saveEmails, twice, work, type Call, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const world = () => mailWorld(convexTest(schema, modules));
const asks = (title: string, more = {}) => work({ ref: undefined, title, ...more });
const made = async (w: MailWorld) => (await rows(w, "tasks")).filter((row) => !["SHOP-1", "FARM-1"].includes(row.identifier));
const patch = (w: MailWorld, id: Id<"tasks">, status: "Done" | "Cancelled") =>
  w.t.run((ctx) => ctx.db.patch(id, { statusId: w.status[status], statusCategory: status === "Done" ? "completed" : "canceled" }));

describe("a new task from an email that has one", () => {
  it("is refused with that task first, then what to do, and nothing is saved, the call's emails neither", async () => {
    const w = await world();
    const { key } = (await saveEmails(w.admin, first({ tasks: [asks("Change the menu", { quote: "change the menu" })] }))).tasks[0];
    const status = (await saveEmails(w.admin, first({ tasks: [asks("Change the menu")] }))).tasks[0].status.to;
    const again: Call = first({ emails: [email(), reply()], tasks: [asks("A new menu for the start page", { quote: "change the menu" })] });
    expect(await refused(w, w.admin, again)).toBe(
      `tasks 1 ("A new menu for the start page"): This email has a task already: ${key} "Change the menu" (${status}). The same request, in other words or finished: make no task. Tell the person which task it is and its status; only they say whether a finished one opens again. The email should be on it: send the whole call again, its emails too, with that task's key as "ref" instead of title. Another request, which that task is not: the whole call again with "besides": ["${key}"] on this task. Nothing was saved.`,
    );
    // The key stands nowhere as the ref to send: which task is right is the agent's to say.
    expect(await refused(w, w.admin, again)).not.toContain(`"ref": "${key}"`);
    // Both ways on are what the tool takes.
    const [same] = await twice(w, w.admin, { ...again, tasks: [work({ ref: key })] });
    expect(same.tasks[0]).toMatchObject({ key, created: false, status: { outcome: "already" } });
    const [other] = await twice(w, w.admin, { ...again, tasks: [asks("A new menu for the start page", { besides: [key] })] });
    expect(other.tasks[0]).toMatchObject({ created: true });
    expect(await made(w)).toHaveLength(2);
  });

  it("is refused again when besides leaves one out, with all of them named", async () => {
    const w = await world();
    const { tasks } = await saveEmails(w.admin, first({ tasks: [asks("One"), asks("Two")] }));
    const keys = tasks.map(({ key }) => key);
    const said = await refused(w, w.admin, first({ tasks: [asks("Three", { besides: [keys[0]] })] }));
    expect(said).toContain(`"besides": ${JSON.stringify(keys)}`);
    expect(said).toMatch(/has tasks already: \S+ "One" \(.+\), \S+ "Two" \(/);
    expect((await twice(w, w.admin, first({ tasks: [asks("Three", { besides: keys })] })))[0].tasks[0].created).toBe(true);
    // A task nobody has is no answer.
    expect(await refused(w, w.admin, first({ tasks: [asks("Four", { besides: [...keys, "SHOP-99"] })] }))).toMatch(/SHOP-99 not found/);
  });

  it("the tasks of one call do not stand in each other's way, in any order, also with a known one", async () => {
    const w = await world();
    const two = first({ tasks: [asks("One"), asks("Two")] });
    expect((await twice(w, w.admin, two))[1].tasks.map(({ created }) => created)).toEqual([false, false]);
    // The new one comes first: the two after it are in the call too.
    const [more] = await twice(w, w.admin, first({ tasks: [asks("Three"), asks("One"), asks("Two")] }));
    expect(more.tasks.map(({ created }) => created)).toEqual([true, false, false]);
    const w2 = await world();
    await saveEmails(w2.admin, first({ tasks: [work()] }));
    expect((await twice(w2, w2.admin, first({ tasks: [work(), asks("Besides the menu")] })))[0].tasks[1].created).toBe(true);
  });

  it("counts every task on that email, whoever put it there, and none of another email", async () => {
    const w = await world();
    const { emails } = await saveEmails(w.admin, first({ emails: [email(), reply()] }));
    await asAdmin(w).mutation(api.tasks.create, { title: "By hand", projectId: w.shop, email: { messageId: emails[0].messageId, quote: "menu" } });
    await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", source: { ref: "gmail:t1", email: "m1" } }] });
    const said = await refused(w, w.admin, first({ tasks: [asks("New")] }));
    expect(said).toContain('"By hand"');
    expect(said).toContain('SHOP-1 "The menu"');
    expect((await twice(w, w.admin, first({ emails: [email(), reply()], tasks: [asks("New", { email: "#2" })] })))[0].tasks[0].created).toBe(true);
  });

  it("counts one that was made from it and has moved on, a finished, a cancelled and an archived one", async () => {
    const w = await world();
    const { id, key } = (await saveEmails(w.admin, first({ tasks: [asks("Change the menu")] }))).tasks[0];
    await saveEmails(w.admin, { thread: "gmail:t1", emails: [reply()], tasks: [work({ ref: key })] });
    const again = first({ tasks: [asks("Menu")] });
    expect(await refused(w, w.admin, again)).toContain(`${key} "Change the menu"`);
    await patch(w, id, "Done");
    expect(await refused(w, w.admin, again)).toContain(`${key} "Change the menu" (Done)`);
    await patch(w, id, "Cancelled");
    expect(await refused(w, w.admin, again)).toContain("(Cancelled)");
    await asAdmin(w).mutation(api.tasks.archive, { id });
    expect(await refused(w, w.admin, again)).toContain("(archived)");
    expect((await twice(w, w.admin, first({ tasks: [asks("Menu", { besides: [key] })] })))[0].tasks[0].created).toBe(true);
    // Deleted for good: nothing is left to know of.
    await saveEmails(w.admin, first({ thread: "gmail:t3", emails: [email({ id: "x1", at: "2026-12-09T09:00:00Z", text: "The logo is blurry." })], tasks: [asks("Logo")] }));
    const logo = (await made(w)).find(({ title }) => title === "Logo")!;
    await asAdmin(w).mutation(api.tasks.trash.trash, { taskId: logo._id });
    expect((await saveEmails(w.admin, { thread: "gmail:t3", tasks: [asks("Sharper logo", { email: "x1" })] })).tasks[0].created).toBe(true);
  });

  it("counts one that only named it and has moved on, everywhere a new one is about to be made, and no deleted one", async () => {
    for (const order of [["#1", "#2"], ["#2", "#1"]]) {
      const w = await world();
      const emails = [email(), reply()];
      for (const one of order) await saveEmails(w.admin, first({ emails, tasks: [work({ email: one })] }));
      const again = first({ tasks: [asks("Menu")] });
      expect(await refused(w, w.admin, again)).toContain('This email has a task already: SHOP-1 "The menu"');
      expect((await saveEmails(w.admin, first())).alreadyOn).toMatchObject({ tasks: [{ key: "SHOP-1" }] });
      expect(await refused(w, w.oscarsAgent, again)).not.toContain("SHOP-1");
      const made = w.admin.mutation(api.mcp.write.saveTasks, { items: [{ title: "Menu", project: "SHOP", externalRefs: ["gmail:t1"] }] });
      await expect(made).rejects.toThrow(/This thread has: SHOP-1 "The menu"/);
      // The screens show it on the email it is about.
      const shown = await asAdmin(w).query(api.docs.mail.queries.thread, { docId: (await rows(w, "docMessages"))[0].docId });
      expect(shown!.emails.map(({ tasks }) => tasks.length)).toEqual([0, 1]);
      await asAdmin(w).mutation(api.tasks.trash.trash, { taskId: w.menu });
      expect((await saveEmails(w.admin, again)).tasks[0].created).toBe(true);
    }
  });

  it("knows its task in a thread with any number of others, and refuses when one email has too many to look at", async () => {
    const w = await world();
    const others = (messageId: Id<"docMessages">, docId: Id<"docs">, count: number) =>
      w.t.run(async (ctx) => {
        for (let i = 0; i < count; i += 1) await ctx.db.insert("docTasks", { orgId: ORG_ID, docId, taskId: w.menu, messageId, createdBy: w.userId, createdAt: i });
      });
    const { thread, emails } = await saveEmails(w.admin, first({ emails: [email(), reply()] }));
    await others(emails[1].messageId, thread.docId, 600);
    const call = first({ tasks: [asks("Change the menu")] });
    const { key } = (await saveEmails(w.admin, call)).tasks[0];
    await others(emails[1].messageId, thread.docId, 600);
    // The same call finds its task, another one hears of it, and so does one that names no task.
    expect((await twice(w, w.admin, call))[0].tasks[0]).toMatchObject({ key, created: false });
    expect(await refused(w, w.admin, first({ tasks: [asks("Menu")] }))).toContain(`${key} "Change the menu"`);
    expect((await saveEmails(w.admin, first())).alreadyOn?.tasks).toMatchObject([{ key }]);
    expect(await refused(w, w.admin, { thread: "gmail:t1", tasks: [asks("Footer", { email: "m2", besides: ["SHOP-1"] })] })).toMatch(/This email has more than 100 tasks/);
  });

  it("with a task the caller cannot open is refused without its key or title, and there is a way on", async () => {
    const w = await world();
    const { key } = (await saveEmails(w.admin, first({ tasks: [asks("Secret redesign", { assignees: [] })] }))).tasks[0];
    const said = await refused(w, w.mia, first({ tasks: [asks("Change the menu")] }));
    expect(said).toMatch(/This email has a task already that you cannot open\. Make no task before an admin says whether that one is this request\. If it is not, send the emails without this task, and make it with save_tasks without source\. Nothing was saved\.$/);
    expect(said).not.toMatch(new RegExp(`Secret|${key}`));
    expect(await refused(w, w.mia, first({ tasks: [asks("Change the menu", { besides: [key] })] }))).toMatch(new RegExp(`${key} not found`));
    // With one of hers on it too: that one is named.
    await saveEmails(w.admin, first({ tasks: [work()] }));
    expect(await refused(w, w.mia, first({ tasks: [asks("Change the menu", { besides: ["SHOP-1"] })] }))).toMatch(/you cannot open, and SHOP-1 "The menu" \(/);
    await saveEmails(w.mia, first());
    const { items } = await w.mia.mutation(api.mcp.write.saveTasks, { items: [{ title: "Change the menu", project: "SHOP", assignees: ["me"] }] });
    expect(items[0].action).toBe("created");
    // Another workspace has its own thread of that name: no word of this one.
    expect(await refused(w, w.stranger, first({ project: undefined, tasks: [asks("Menu")] }))).toMatch(/needs its project/);
  });

  it("takes besides for a new task only", async () => {
    const w = await world();
    expect(await refused(w, w.admin, first({ tasks: [work({ besides: ["SHOP-1"] })] }))).toMatch(/tasks 1: besides is for a new task/);
  });
});

describe("save_tasks with an email as source", () => {
  const add = (w: MailWorld, items: { title?: string; ref?: string; parent?: string; besides?: string[]; source?: { ref: string; email?: string; quote?: string } }[]) =>
    w.admin.mutation(api.mcp.write.saveTasks, { items: items.map((item) => ({ ...(item.ref || item.parent ? {} : { project: "SHOP" }), ...item })) });
  const m1 = { ref: "gmail:t1", email: "m1" };

  it("has the same rule for a new task that names the email exactly", async () => {
    const w = await world();
    const { key } = (await saveEmails(w.admin, first({ tasks: [asks("Change the menu")] }))).tasks[0];
    const before = await everything(w);
    await expect(add(w, [{ title: "Menu", source: m1 }])).rejects.toThrow(new RegExp(`Item 1 \\(Menu\\): This email has a task already: ${key} .*Nothing was saved`));
    expect(await everything(w)).toEqual(before);
    expect((await add(w, [{ title: "Menu", source: m1, besides: [key] }])).items[0].action).toBe("created");
  });

  it("lets items of one call and sub-tasks of the task through, and a task that is there", async () => {
    const w = await world();
    await saveEmails(w.admin, first());
    const { items } = await add(w, [{ title: "One", source: m1 }, { title: "Two", source: m1 }]);
    expect(items.map(({ action }) => action)).toEqual(["created", "created"]);
    const w2 = await world();
    const { key } = (await saveEmails(w2.admin, first({ tasks: [asks("Change the menu")] }))).tasks[0];
    expect((await add(w2, [{ title: "Draw it", parent: key, source: m1 }])).items[0].action).toBe("created");
    expect((await add(w2, [{ ref: "SHOP-1", source: m1 }])).items[0].action).toBe("updated");
  });

  it("leaves a task that save_emails knows again", async () => {
    const w = await world();
    await saveEmails(w.admin, first());
    const { items } = await add(w, [{ title: "Change the menu", source: m1 }]);
    expect((await twice(w, w.admin, first({ tasks: [asks("Change the menu")] })))[0].tasks[0]).toMatchObject({ key: items[0].identifier, created: false });
  });
});
