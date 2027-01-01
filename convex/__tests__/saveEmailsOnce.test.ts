/// <reference types="vite/client" />
// @vitest-environment node

// One relation between a task and a thread, and one identity of an email
// (docs/plan-client-emails-build.md §4): whatever way an id, a ref or a call
// comes in, the same email is the same row and a task is linked to it once.

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { ORG_ID, asAdmin } from "./helpers/billingWorld";
import { FOOTER, email, everything, first, mailWorld, refused, reply, rows, saveEmails, task, twice, work, type Call, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const world = () => mailWorld(convexTest(schema, modules));
const made = (more: Parameters<typeof work>[0] = {}) => work({ ref: undefined, title: "Lighter button", ...more });

const mailsOf = async (w: MailWorld, taskId: Id<"tasks">) => (await asAdmin(w).query(api.docs.mail.queries.ofTask, { taskId })).map(({ docId }) => docId);
const saveTask = (w: MailWorld, item: Record<string, unknown>, as = w.admin) => as.mutation(api.mcp.write.saveTasks, { items: [item] });

describe("a task and a thread have one link", () => {
  it("an outside id put on a task links the thread that is here, once", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first());
    await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1#2"] });
    await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1"] });
    expect(await rows(w, "docTasks")).toMatchObject([{ docId: thread.docId, taskId: w.menu }]);
    expect(await mailsOf(w, w.menu)).toEqual([thread.docId]);
  });

  it("a thread that comes later links the tasks that carry its id, and no other", async () => {
    const w = await world();
    await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1#2"] });
    await saveTask(w, { title: "Of a thread whose id begins alike", project: "SHOP" });
    await w.t.run(async (ctx) => {
      const other = (await ctx.db.query("tasks").order("desc").first())!;
      await ctx.db.insert("taskExternalRefs", { orgId: other.orgId, taskId: other._id, ref: "gmail:t10", createdAt: 0 });
    });
    const [{ thread }] = await twice(w, w.admin, first());
    expect(await rows(w, "docTasks")).toMatchObject([{ docId: thread.docId, taskId: w.menu }]);
    // The email it is about is settled by whoever says it.
    const [saved] = await twice(w, w.admin, first({ tasks: [work()] }));
    expect(await rows(w, "docTasks")).toMatchObject([{ messageId: saved.emails[0].messageId, effect: "work" }]);
  });

  it("another client's thread never comes onto a task, whichever of the two is there first", async () => {
    const w = await world();
    await saveEmails(w.admin, first());
    await expect(saveTask(w, { ref: "FARM-1", externalRefs: ["gmail:t1#2"] })).rejects.toThrow(/The project FARM belongs to another client than the thread/);
    await saveTask(w, { ref: "FARM-1", externalRefs: ["gmail:t2"] });
    await saveEmails(w.admin, first({ thread: "gmail:t2", emails: [reply()] }));
    expect(await mailsOf(w, w.barn)).toEqual([]);
    expect(await rows(w, "docTasks")).toEqual([]);
  });

  it("another client's thread never comes onto a task made in Docs, from a comment, or named as a source", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first());
    const { docId } = thread;
    const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Somebody should do this" }] }] };
    await asAdmin(w).mutation(api.docs.comments.start, { docId, content });
    const commentId = (await rows(w, "docComments"))[0]._id;
    const before = await everything(w);
    const other = /The project FARM belongs to another client than the thread "Our menu"/;
    await expect(asAdmin(w).mutation(api.docs.tasks.create, { docId, known: [], lines: [{ title: "Other client", parent: w.barn, assigneeIds: [] }] })).rejects.toThrow(other);
    await expect(saveTask(w, { ref: "FARM-1", source: { ref: docId } })).rejects.toThrow(other);
    expect(await everything(w)).toEqual(before);
    // From before the conversion, when the page does not know how many emails it has.
    await w.t.run(async (ctx) => await ctx.db.patch(docId, { call: { source: "gmail", at: 1, from: email().from } }));
    await expect(saveTask(w, { ref: "FARM-1", source: { ref: docId } })).rejects.toThrow(other);
    // In the client's own project all of them are as before.
    await asAdmin(w).mutation(api.docs.comments.createTask, { commentId, title: "From a comment", assigneeIds: [] });
    await asAdmin(w).mutation(api.docs.tasks.create, { docId, known: [], lines: [{ title: "Same client", parent: w.menu, assigneeIds: [] }] });
    expect((await rows(w, "docTasks")).map((link) => link.docId)).toEqual([docId, docId]);
  });

  it("a task that a person moved to another client keeps its emails, and an agent that finds it by its id does not move it back", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ tasks: [work()] }));
    await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1"] });
    await asAdmin(w).mutation(api.tasks.update, { id: w.menu, projectId: w.farm });
    await saveTask(w, { title: "The menu", project: "SHOP", externalRefs: ["gmail:t1"] });
    expect((await task(w, w.menu)).projectId).toBe(w.farm);
    expect(await mailsOf(w, w.menu)).toEqual([thread.docId]);
  });

  it("another client's thread: who cannot open it puts its id on a task as before, and hears nothing of it", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ project: "FARM" }));
    const answer = await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1"] }, w.mia);
    for (const word of ["Our menu", thread.docId]) expect(JSON.stringify(answer)).not.toContain(word);
    expect(await rows(w, "docTasks")).toEqual([]);
  });

  it("whoever puts the id on the task, it is linked, and only those see the emails who may open them", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first());
    await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", assignees: ["me", "oscar@agency.test"] }] });
    const answer = await saveTask(w, { ref: "SHOP-1", externalRefs: ["gmail:t1"] }, w.oscarsAgent);
    for (const word of ["Our menu", thread.docId]) expect(JSON.stringify(answer)).not.toContain(word);
    expect(await rows(w, "docTasks")).toMatchObject([{ docId: thread.docId, taskId: w.menu }]);
    expect(await mailsOf(w, w.menu)).toEqual([thread.docId]);
    const oscar = w.t.withIdentity({ subject: "user_oscar", issuer: "https://clerk.test", org_id: ORG_ID });
    expect(await oscar.query(api.docs.mail.queries.ofTask, { taskId: w.menu })).toEqual([]);
  });

  it("an id that was passed over is looked at again when the task moves, and when it is sent again", async () => {
    for (const again of ["move", "send"] as const) {
      const w = await world();
      await saveTask(w, { ref: "FARM-1", externalRefs: ["gmail:t1"] });
      const { thread } = await saveEmails(w.admin, first());
      expect(await rows(w, "docTasks")).toEqual([]);
      if (again === "move") await saveTask(w, { ref: "FARM-1", project: "SHOP" });
      else {
        await w.t.run(async (ctx) => {
          await ctx.db.patch(w.farm, { clientId: w.clientId });
        });
        await saveTask(w, { ref: "FARM-1", externalRefs: ["gmail:t1"] });
      }
      expect(await rows(w, "docTasks")).toMatchObject([{ docId: thread.docId, taskId: w.barn }]);
    }
  });

  it("the conversion links what only an id held together, a dry run only counts it", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first());
    await w.t.run(async (ctx) => {
      for (const [taskId, ref] of [[w.menu, "gmail:t1#2"], [w.barn, "gmail:t1"]] as const) await ctx.db.insert("taskExternalRefs", { orgId: (await ctx.db.get(taskId))!.orgId, taskId, ref, createdAt: 0 });
    });
    const run = (dryRun: boolean) => w.t.action(internal.docs.mail.backfill.run, { dryRun });
    expect(await run(true)).toMatchObject({ pages: 1, emails: 0, broken: [] });
    expect(await rows(w, "docTasks")).toEqual([]);
    expect(await run(false)).toMatchObject({ pages: 1, broken: [] });
    expect(await rows(w, "docTasks")).toMatchObject([{ docId: thread.docId, taskId: w.menu }]);
    expect(await run(true)).toMatchObject({ pages: 0 });
  });

  it("holds however many threads a task has", async () => {
    const w = await world();
    const nth = (i: number): Call => first({ thread: `gmail:t${i}`, emails: [email({ id: `m${i}`, text: `The request number ${i}, please.`, at: new Date(Date.UTC(2026, 10, 1, 8, 2 * i)).toISOString() })], tasks: [work()] });
    for (let i = 1; i <= 60; i += 1) await saveEmails(w.admin, nth(i));
    await asAdmin(w).mutation(api.tasks.update, { id: w.menu, statusId: w.status.Done });
    for (const i of [1, 51, 60]) {
      const [, again] = await twice(w, w.admin, nth(i));
      expect(again.tasks[0]).toMatchObject({ link: "known", status: { outcome: "already", to: "Done" } });
    }
    expect(await rows(w, "docTasks")).toHaveLength(60);
    // The newest are shown.
    expect((await mailsOf(w, w.menu)).at(-1)).toBe((await saveEmails(w.admin, nth(60))).thread.docId);
    // The newest email is shown, also in the thread that was linked first.
    await saveEmails(w.admin, { ...nth(1), emails: [reply({ id: "newest" })] });
    expect((await mailsOf(w, w.menu)).at(-1)).toBe((await saveEmails(w.admin, nth(1))).thread.docId);
  });
});

describe("an email is one email", () => {
  it("one email can be split into as many tasks as the agent says", async () => {
    const w = await world();
    const titles = ["Design the menu", "Build the menu", "Connect the menu to the shop"];
    const [saved] = await twice(w, w.admin, first({ tasks: titles.map((title) => made({ title })) }));
    expect(saved.tasks.map(({ title, created }) => [title, created])).toEqual(titles.map((title) => [title, true]));
    for (const { id } of saved.tasks) expect(await mailsOf(w, id)).toEqual([saved.thread.docId]);
  });

  it("sent twice in one call, it makes one task of one title", async () => {
    const w = await world();
    for (const emails of [[email(), email()], [email(), email({ id: undefined })], [email(), email({ id: "hers-1" })]]) {
      expect(await refused(w, w.admin, first({ emails, tasks: [made(), made({ email: "#2" })] }))).toMatch(/tasks 1 and 2 are new tasks with one title from one email/);
    }
    expect(await refused(w, w.admin, first({ tasks: [made(), made({ email: "m1" })] }))).toMatch(/tasks 1 and 2/);
  });

  it("is found among any number of one minute, with the task it has", async () => {
    const w = await world();
    for (let k = 0; k < 5; k += 1) {
      const emails = Array.from({ length: 50 }, (_, i) => email({ id: `o${k}-${i}`, from: `o${k}-${i}@test.com`, at: "2026-12-01T08:59:59Z", text: `Batch ${k} ${i}` }));
      await saveEmails(w.admin, first({ project: "FARM", thread: `gmail:other${k}`, emails }));
    }
    const [saved, again] = await twice(w, w.admin, first({ thread: undefined, tasks: [made()] }));
    expect(again).toMatchObject({ thread: { docId: saved.thread.docId, created: false }, tasks: [{ id: saved.tasks[0].id, created: false }] });
  });

  it("with a line more in another mailbox it is the same one, with the task it has", async () => {
    const w = await world();
    const saved = await saveEmails(w.admin, first({ tasks: [made()] }));
    const [hers] = await twice(w, w.admin, first({ thread: "gmail:hers", emails: [email({ id: "hers-1", text: `${email().text}\n\nSent from my phone` })], tasks: [made()] }));
    expect(hers).toMatchObject({ thread: { docId: saved.thread.docId, total: 1 }, emails: [{ outcome: "longer" }], tasks: [{ id: saved.tasks[0].id, created: false }] });
  });

  it("the same call later makes no second task, also when its id is on other words and its words came under another id", async () => {
    for (const at of ["2026-12-01", "2026-12-01T09:00:20Z"]) {
      const w = await world();
      await saveEmails(w.admin, first({ emails: [email({ id: "1", at, text: FOOTER })] }));
      const call = first({ emails: [email({ id: "1" })], tasks: [made()] });
      const saved = await saveEmails(w.admin, call);
      await saveEmails(w.admin, first({ emails: [email({ id: "18c2f0" })] }));
      const [again] = await twice(w, w.admin, call);
      expect(again.tasks).toMatchObject([{ id: saved.tasks[0].id, created: false }]);
    }
  });

  it("with its id and words it is the same one at another hour, however short, and refused on another day", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ emails: [email({ text: "Thanks!" })] }));
    const [again] = await twice(w, w.admin, first({ emails: [email({ text: "Thanks!", at: "2026-12-01T10:00:00Z" })] }));
    expect(again).toMatchObject({ thread: { total: 1 }, emails: [{ outcome: "same", matchedBy: "id" }] });
    expect(await refused(w, w.admin, first({ emails: [email({ text: "Thanks!", at: "2026-12-09T09:00:00Z" })], tasks: [made()] }))).toMatch(/is already on another email of this thread/);
  });

  it("before the conversion too, a day without a time finds the one of that day", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ emails: [email({ id: undefined })] }));
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("docMessages").first())!;
      await ctx.db.patch(row._id, { externalId: "#1", text: email().text, hash: undefined, snippet: undefined, chars: undefined, ours: undefined });
      for (const table of ["docMessageTexts", "docMessageWords"] as const) for (const { _id } of await ctx.db.query(table).collect()) await ctx.db.delete(_id);
    });
    const again = await saveEmails(w.admin, first({ thread: thread.docId, emails: [email({ at: "2026-12-01" })] }));
    expect(again).toMatchObject({ thread: { total: 1 }, emails: [{ outcome: "same" }] });
  });

  it("a call whose task a person moved to another client since still saves what is new in it", async () => {
    const w = await world();
    const call = first({ tasks: [made()] });
    const { tasks } = await saveEmails(w.admin, call);
    await saveEmails(w.admin, first({ emails: [reply()], tasks: [work({ ref: tasks[0].key, email: "#1" })] }));
    await asAdmin(w).mutation(api.tasks.update, { id: tasks[0].id, projectId: w.farm });
    const later = email({ id: "m3", at: "2026-12-05T10:00:00Z", text: "One more thing for you to look at, please." });
    const again = await saveEmails(w.admin, { ...call, emails: [...call.emails!, later] });
    expect(again).toMatchObject({ thread: { total: 3 }, tasks: [{ id: tasks[0].id, created: false, link: "older" }] });
  });

  it("a place in the call is no id: it is not kept as one", async () => {
    const w = await world();
    const saved = await saveEmails(w.admin, first({ emails: [email({ id: "#1" })] }));
    expect(saved.emails[0].id).toBeUndefined();
    expect((await rows(w, "docMessages"))[0].externalId).toBe("");
    await saveEmails(w.admin, first({ emails: [reply()], tasks: [made({ email: "#1" })] }));
    const [link] = await rows(w, "docTasks");
    expect((await rows(w, "docMessages")).find(({ _id }) => _id === link.messageId)).toMatchObject({ externalId: "m2" });
  });

  it("with its id, sender and time it is found without a thread, whatever became of its words", async () => {
    const w = await world();
    const call = first({ thread: undefined, tasks: [made()] });
    const saved = await saveEmails(w.admin, call);
    const before = await everything(w);
    const again = await saveEmails(w.admin, { ...call, emails: [email({ text: "Please update the homepage menu, Adam." })] });
    expect(again).toMatchObject({ thread: { docId: saved.thread.docId, created: false, foundBy: "email" }, emails: [{ outcome: "kept" }], tasks: [{ id: saved.tasks[0].id, created: false }] });
    expect(await everything(w)).toEqual(before);
  });

  it("an id that agents make up does not join what is not one email", async () => {
    const w = await world();
    const text = (words: string) => `Hello Adam, this is about ${words} and nothing else.`;
    const saved = await saveEmails(w.admin, first({ thread: undefined, emails: [email({ id: "1", text: text("the menu") })] }));
    for (const other of [{ at: "2026-12-05T09:00:00Z" }, { from: "Ben <ben@bakery.test>" }, { to: "mia@agency.test" }]) {
      const next = await saveEmails(w.admin, first({ thread: undefined, emails: [email({ id: "1", text: text(Object.values(other)[0]), ...other })] }));
      expect(next.thread).toMatchObject({ created: true });
      expect(next.thread.docId).not.toBe(saved.thread.docId);
    }
    // Of another client it is never the same.
    expect((await saveEmails(w.admin, first({ thread: undefined, project: "FARM", emails: [email({ id: "1", text: text("the barn") })] }))).thread.created).toBe(true);
  });

  it("two emails of one minute with one made-up id stay two, each with its own words", async () => {
    for (const thread of ["gmail:t2", undefined]) {
      const w = await world();
      const saved = await saveEmails(w.admin, first({ thread: thread && "gmail:t1", emails: [email({ id: "1" })] }));
      const words = "Hi Adam, the address on the invoice is wrong, please change it.";
      const next = await saveEmails(w.admin, first({ thread, emails: [email({ id: "1", text: words, at: new Date(Date.parse(email().at) + 40_000).toISOString() })], tasks: [made({ title: "Fix invoice address" })] }));
      expect(next).toMatchObject({ thread: { created: true }, emails: [{ outcome: "new" }], tasks: [{ created: true }] });
      expect(next.thread.docId).not.toBe(saved.thread.docId);
      expect((await rows(w, "docMessageTexts")).map(({ text }) => text)).toContain(words);
      // Also at the very same time, when the mailbox says that the threads are two.
      if (thread) expect((await saveEmails(w.admin, first({ thread: "gmail:t3", emails: [email({ id: "1", text: "Hi Adam, and a third request: new opening hours." })] }))).thread.created).toBe(true);
    }
  });

  it("is found by the id of every mailbox it is in, and the answer names one that works", async () => {
    const w = await world();
    const saved = await saveEmails(w.admin, first());
    const [hers] = await twice(w, w.mia, first({ thread: "gmail:hers", emails: [email({ id: "hers-1" })] }));
    expect(hers).toMatchObject({ thread: { docId: saved.thread.docId }, emails: [{ id: "hers-1", messageId: saved.emails[0].messageId }], onNoTask: [0] });
    expect(await rows(w, "docMessageIds")).toMatchObject([{ messageId: saved.emails[0].messageId, externalId: "hers-1" }]);
    for (const id of ["m1", "hers-1"]) {
      const [named] = await twice(w, w.mia, { thread: hers.thread.docId, tasks: [work({ email: id })] });
      expect(named.tasks[0].messageId).toBe(saved.emails[0].messageId);
    }
    // Also without a thread.
    expect((await saveEmails(w.mia, { project: "SHOP", tasks: [work({ email: "hers-1" })] })).thread.docId).toBe(saved.thread.docId);
  });

  it.each(["", " ", "#1"])("%j names no email, also when some have no id", async (id) => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ emails: [email({ id: undefined }), reply({ id: undefined })] }));
    const source = { ref: thread.docId, email: id, quote: FOOTER };
    await expect(saveTask(w, { ref: "SHOP-1", source })).rejects.toThrow(/has no email/);
    await expect(saveTask(w, { title: "Footer", project: "SHOP", source })).rejects.toThrow(/is made by save_emails/);
    expect(await rows(w, "docTasks")).toEqual([]);
  });

  it("an id that was not taken over is not named in the answer", async () => {
    const w = await world();
    const footer = reply({ text: "The footer needs our new opening hours." });
    await saveEmails(w.admin, first({ emails: [email({ id: "1" }), { ...footer, id: undefined }] }));
    // Another chat numbers them its own way: the words say which one it is, and "1" stays where it was.
    const [{ emails, tasks }] = await twice(w, w.admin, first({ emails: [{ ...footer, id: "1" }], tasks: [made({ email: "1" })] }));
    expect(emails).toMatchObject([{ outcome: "same", matchedBy: "minute" }]);
    expect(emails[0].id).toBeUndefined();
    expect(tasks[0].messageId).toBe(emails[0].messageId);
  });
});

it("a hidden task's title cannot be tried out", async () => {
  const w = await world();
  await saveEmails(w.admin, first({ tasks: [made({ title: "Secret redesign", assignees: [] })] }));
  const said = async (title: string) => (await refused(w, w.mia, first({ tasks: [made({ title })] }))).replace(title, "…");
  expect(await said("Secret redesign")).toBe(await said("Secret redesigm"));
  expect(await task(w, w.menu)).toMatchObject({ title: "The menu" });
});
