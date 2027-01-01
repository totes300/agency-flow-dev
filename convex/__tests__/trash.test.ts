// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRASH_MS } from "../../lib/docs/trash";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { asAdmin, asMember } from "./helpers/billingWorld";
import { email, first, mailWorld, reply, rows, saveEmails, work, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.ts");

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2027-01-10T09:00:00Z") }));
afterEach(() => void vi.useRealTimers());

const settle = (w: MailWorld) => w.t.finishAllScheduledFunctions(vi.runAllTimers);
const pages = api.docs.pages;
const listed = (as: ReturnType<typeof asAdmin>, find = "") => as.query(api.docs.trash.list, { find, limit: 50 });
/** Every row that names the page, in the tables of pages and in the links of tasks. */
const left = async (w: MailWorld, docId: Id<"docs">) => {
  const tables = ["docs", "docBodies", "docTexts", "docMessages", "docMessageIds", "docMessageTexts", "docMessageWords", "docTasks", "docExternalRefs", "docThreads", "docComments", "docThreadPeople", "docFavorites", "docVersions"] as const;
  const found = await Promise.all(tables.map(async (table) => ((await rows(w, table)) as { _id: string; docId?: string }[]).filter((row) => row._id === docId || row.docId === docId).map(() => table)));
  return [...new Set(found.flat())];
};

async function withThread() {
  const w = await mailWorld(convexTest(schema, modules));
  const { thread } = await saveEmails(w.admin, first({ emails: [email(), reply()], tasks: [work()] }));
  await settle(w);
  return { ...w, docId: thread.docId };
}

describe("Trash", () => {
  it("shows what was deleted, by whom and what it is on, to who may bring it back", async () => {
    const w = await withThread();
    await asMember(w).mutation(pages.trash, { docId: w.docId });
    const own = await asMember(w).mutation(pages.create, { place: { kind: "private" }, title: "My list" });
    await asMember(w).mutation(pages.trash, { docId: own });
    const barn = await asAdmin(w).mutation(pages.create, { place: { kind: "project", projectId: w.farm }, title: "Barn notes" });
    await asAdmin(w).mutation(pages.create, { place: { kind: "project", projectId: w.farm }, parentDocId: barn });
    await asAdmin(w).mutation(pages.trash, { docId: barn });

    const thread = { _id: w.docId, title: "Our menu", emails: 2, tasks: ["SHOP-1"], deletedBy: "Mia", project: { name: "Shop" } };
    expect((await listed(asAdmin(w))).rows).toMatchObject([{ _id: barn, inside: 1, mayErase: true }, { ...thread, mayErase: true }]);
    expect((await listed(asMember(w))).rows).toMatchObject([{ _id: own, mayErase: true }, { ...thread, mayErase: false }]);
    expect((await listed(asAdmin(w), "menu")).rows).toHaveLength(1);
    await expect(asMember(w).mutation(api.docs.trash.erase, { docId: w.docId })).rejects.toThrow("Only admins");

    await asMember(w).mutation(pages.restore, { docId: w.docId });
    expect((await listed(asMember(w))).rows).toHaveLength(1);
  });

  it("deleted forever, a thread leaves nothing but its task and that task's picture, and can be saved anew", async () => {
    const w = await withThread();
    const as = asAdmin(w);
    await as.mutation(pages.setFavorite, { docId: w.docId, favorite: true });
    const picture = await w.t.run(async (ctx) => {
      const mail = (await ctx.db.query("docMessages").first())!;
      const fileId = await ctx.storage.store(new Blob(["x"]));
      return await ctx.db.insert("attachments", { orgId: mail.orgId, taskId: w.menu, fileId, fileName: "menu.png", fileSize: 1, mimeType: "image/png", userId: w.userId, createdAt: 1, messageId: mail._id, inText: 1 });
    });
    await expect(as.mutation(api.docs.trash.erase, { docId: w.docId })).rejects.toThrow("not in Trash");
    await as.mutation(pages.trash, { docId: w.docId });
    await as.mutation(api.docs.trash.erase, { docId: w.docId });

    expect(await as.query(pages.get, { docId: w.docId })).toBeNull();
    const again = await saveEmails(w.admin, first({ emails: [email()] }));
    expect(again.thread).toMatchObject({ created: true, total: 1 });
    expect(again.thread.docId).not.toBe(w.docId);

    await settle(w);
    expect(await left(w, w.docId)).toEqual([]);
    expect(await left(w, again.thread.docId)).toContain("docMessages");
    const { task, file } = await w.t.run(async (ctx) => ({ task: await ctx.db.get(w.menu), file: await ctx.db.get(picture) }));
    expect(task).not.toBeNull();
    expect(file).toMatchObject({ fileName: "menu.png" });
    expect(file).not.toHaveProperty("messageId");
  });

  it("a thread whose list was deleted too comes back into a new one", async () => {
    const w = await withThread();
    const as = asAdmin(w);
    const calls = (await as.query(pages.get, { docId: w.docId }))!.parentDocId!;
    await as.mutation(pages.trash, { docId: w.docId });
    await as.mutation(pages.trash, { docId: calls });
    await as.mutation(api.docs.trash.erase, { docId: calls });
    await as.mutation(pages.restore, { docId: w.docId });
    const { above } = (await as.query(pages.get, { docId: w.docId }))!;
    expect(above).toMatchObject([{ isCalls: true }]);
    expect(above[0]._id).not.toBe(calls);
  });

  it("is emptied after 30 days, each page with what went along and not with what was deleted before", async () => {
    const w = await mailWorld(convexTest(schema, modules));
    const as = asAdmin(w);
    const place = { kind: "company" } as const;
    const top = await as.mutation(pages.create, { place, title: "Top" });
    const [inside, before] = [await as.mutation(pages.create, { place, parentDocId: top, title: "Inside" }), await as.mutation(pages.create, { place, parentDocId: top, title: "Before" })];
    await as.mutation(pages.trash, { docId: top });
    await as.mutation(pages.restore, { docId: top });
    await as.mutation(pages.trash, { docId: top });
    await expect(as.mutation(api.docs.trash.erase, { docId: inside })).rejects.toThrow("goes with that one");
    await as.mutation(pages.restore, { docId: before });
    vi.advanceTimersByTime(1000);
    await as.mutation(pages.trash, { docId: before });

    vi.setSystemTime(Date.now() + TRASH_MS - 1000);
    await w.t.mutation(internal.docs.trash.eraseOld, {});
    await settle(w);
    expect([await left(w, top), await left(w, inside)]).toEqual([[], []]);
    expect((await listed(as)).rows).toMatchObject([{ _id: before }]);
    await as.mutation(pages.restore, { docId: before });
    expect(await as.query(pages.get, { docId: before })).toMatchObject({ archived: false, above: [] });
  });

  it("a client whose pages are all in Trash can be deleted in the app, and they go along; an agent is refused", async () => {
    const w = await mailWorld(convexTest(schema, modules));
    const as = asAdmin(w);
    const { client } = await w.admin.mutation(api.mcp.write.saveClients, { items: [{ name: "Policy Lab" }] }).then(({ items }) => ({ client: items[0].clientId }));
    const { thread } = await saveEmails(w.admin, first({ project: undefined, client }));
    const brief = await as.mutation(pages.ensureBrief, { place: { kind: "client", clientId: client } });
    await expect(as.mutation(api.clients.remove, { id: client })).rejects.toThrow("delete those first");
    await as.mutation(pages.trash, { docId: thread.docId });
    await expect(w.admin.mutation(api.mcp.write.remove, { refs: [client] })).rejects.toThrow("An admin can delete it in the app");
    await as.mutation(api.clients.remove, { id: client });
    await settle(w);
    expect([await left(w, thread.docId), await left(w, brief)]).toEqual([[], []]);
  });
});
