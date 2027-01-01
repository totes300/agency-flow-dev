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
