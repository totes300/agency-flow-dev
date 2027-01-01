/// <reference types="vite/client" />
// @vitest-environment node

// A repeated idempotencyKey tells the first answer again only while the caller
// may still open what it names (convex/lib/mcpReplay.ts).

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { ORG_ID, asAdmin } from "./helpers/billingWorld";
import { first, mailWorld, rows, saveEmails, work, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const world = () => mailWorld(convexTest(schema, modules));
const GONE = /saved before, but something it saved is gone or no longer open to you.*Nothing was saved again/;
const KEY = { idempotencyKey: "key-1" };

const offProject = (w: MailWorld) => w.t.run((ctx) => ctx.db.patch(w.shop, { teamMembers: [] }));
const offTask = (w: MailWorld) => asAdmin(w).mutation(api.tasks.update, { id: w.menu, assigneeIds: [w.userId] });
const noAdmin = (w: MailWorld) =>
  w.t.run(async (ctx) => {
    for (const member of await ctx.db.query("orgMembers").collect()) if (member.userId === w.userId) await ctx.db.patch(member._id, { role: "member" });
  });

type Case = { name: string; call: (w: MailWorld) => Promise<unknown>; lose: (w: MailWorld) => Promise<unknown> };
const cases: Case[] = [
  { name: "save_emails, its thread", call: (w) => saveEmails(w.mia, first({ subject: "Sensitive", tasks: [work()], ...KEY })), lose: offProject },
  { name: "save_emails, its task", call: (w) => saveEmails(w.mia, first({ tasks: [work()], ...KEY })), lose: offTask },
  { name: "save_tasks", call: (w) => w.mia.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", priority: "high" }], ...KEY }), lose: offTask },
  { name: "save_comments", call: (w) => w.mia.mutation(api.mcp.write.saveComments, { items: [{ task: "SHOP-1", body: "Hello" }], ...KEY }), lose: offTask },
  { name: "save_docs", call: (w) => w.mia.mutation(api.mcp.write.saveDocs, { items: [{ project: "SHOP", title: "Notes", markdown: "Words" }], ...KEY }), lose: offProject },
  { name: "save_today", call: (w) => w.mia.mutation(api.mcp.write.saveToday, { add: ["SHOP-1"], ...KEY }), lose: offTask },
  { name: "mark_read", call: (w) => w.mia.mutation(api.mcp.write.markRead, { refs: ["SHOP-1"], ...KEY }), lose: offTask },
  { name: "save_clients", call: (w) => w.admin.mutation(api.mcp.write.saveClients, { items: [{ ref: "client:ACME", name: "Acme" }], ...KEY }), lose: noAdmin },
  { name: "save_projects", call: (w) => w.admin.mutation(api.mcp.write.saveProjects, { items: [{ ref: "SHOP", name: "Shop" }], ...KEY }), lose: noAdmin },
];

describe("a repeated key", () => {
  it.each(cases)("$name: answers as before, and no more once access is gone", async ({ call, lose }) => {
    const w = await world();
    const answer = await call(w);
    expect(await call(w)).toMatchObject({ ...(answer as object), replayed: true, ...("list" in (answer as object) ? { list: expect.anything() } : {}) });
    await lose(w);
    await expect(call(w)).rejects.toThrow(GONE);
  });

  it("the next step of a parent is not named again once it is another task's", async () => {
    const w = await world();
    const one = await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ title: "Salary page", parent: "SHOP-1", assignees: ["me"] }, { title: "Other", project: "SHOP", assignees: ["me"] }] });
    const call = () => w.mia.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", priority: "high" }, { title: "Second", parent: "SHOP-1" }], ...KEY });
    expect(JSON.stringify(await call())).toContain("Salary page");
    await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ ref: one.items[0].identifier, parent: one.items[1].identifier }] });
    await expect(call()).rejects.toThrow(GONE);
  });

  it("the page of an inbox item, and of a deleted comment, is not named again", async () => {
    const w = await world();
    const { items } = await w.admin.mutation(api.mcp.write.saveDocs, { items: [{ project: "SHOP", title: "Secret page", markdown: "Words" }] });
    const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id: w.memberId, label: "Mia" } }] }] };
    await asAdmin(w).mutation(api.docs.comments.start, { docId: items[0].docId, content });
    const note = (await rows(w, "notifications")).find(({ recipientId, docId }) => recipientId === w.memberId && docId === items[0].docId)!;
    const own = await w.mia.mutation(api.mcp.write.saveComments, { items: [{ replyTo: note.docCommentId!, body: "My words" }] });
    const read = () => w.mia.mutation(api.mcp.write.markRead, { refs: [note._id], ...KEY });
    const remove = () => w.mia.mutation(api.mcp.write.remove, { refs: [own.items[0].commentId], idempotencyKey: "key-2" });
    for (const call of [read, remove]) expect(JSON.stringify(await call())).toContain("Secret page");
    await offProject(w);
    for (const call of [read, remove]) await expect(call()).rejects.toThrow(GONE);
  });

  it("who deleted a task hears so again, but not after they stopped being an admin", async () => {
    const w = await world();
    const comment = await w.admin.mutation(api.mcp.write.saveComments, { items: [{ task: "FARM-1", body: "Hello" }] });
    const call = () => w.admin.mutation(api.mcp.write.remove, { refs: [comment.items[0].commentId, "FARM-1"], ...KEY });
    await call();
    expect(await call()).toMatchObject({ replayed: true });
    await noAdmin(w);
    await expect(call()).rejects.toThrow(GONE);
  });

  it("an archived page's name is not told again either", async () => {
    const w = await world();
    const { items } = await w.mia.mutation(api.mcp.write.saveDocs, { items: [{ project: "SHOP", title: "Notes" }] });
    const call = () => w.mia.mutation(api.mcp.write.remove, { refs: [items[0].docId], ...KEY });
    await call();
    expect(await call()).toMatchObject({ replayed: true });
    await offProject(w);
    await expect(call()).rejects.toThrow(GONE);
  });

  it("a person still gets the answer about their own time on a task they were taken off", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.insert("userRates", { orgId: ORG_ID, userId: w.memberId, currency: "EUR", costRate: 50, createdAt: 0, updatedAt: 0 }));
    const call = () => w.mia.mutation(api.mcp.write.saveTimeEntries, { items: [{ task: "SHOP-1", minutes: 30 }], ...KEY });
    await call();
    await offTask(w);
    expect(await call()).toMatchObject({ replayed: true });
    expect((await rows(w, "timeEntries")).filter(({ userId }) => userId === w.memberId)).toHaveLength(1);
  });
});
