// @vitest-environment edge-runtime

/**
 * The comments and time hover cards of the Tasks list: `comments.latestPreview`
 * and `timeEntries.taskPreview`. Who may read, what a member never gets, and
 * that the card's numbers are the task's.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PREVIEW_COMMENT_CAP } from "../comments";
import { PREVIEW_ENTRY_CAP } from "../timeEntries";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

/** A task the member is on, one they are not on, and somebody from another org. */
async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId, taskId } = await addProject(w, { billingType: "t_and_m", startDate: undefined });
  const hidden = await addProject(w, { billingType: "t_and_m", startDate: undefined });
  const design = await w.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("taskAssignees", { orgId: ORG_ID, taskId, userId: w.memberId, assignedAt: now, assignedBy: w.userId });
    const settings = await ctx.db.query("orgSettings").first();
    await ctx.db.patch(settings!._id, { defaultRates: { currency: "EUR", billRate: 100, costRate: 50 } });
    const outsider = await ctx.db.insert("users", { name: "Out", externalId: "user_out", createdAt: now, updatedAt: now });
    await ctx.db.insert("orgMembers", { orgId: "org_other", clerkUserId: "user_out", userId: outsider, role: "admin", joinedAt: now });
    return await ctx.db.insert("workCategories", {
      orgId: ORG_ID, name: "Design", color: "blue", sortOrder: 0, createdAt: now, updatedAt: now, createdBy: w.userId,
    });
  });
  const outsider = w.t.withIdentity({
    subject: "user_out", tokenIdentifier: "test|user_out", org_id: "org_other", org_role: "org:admin",
  } as never);
  return { w, projectId, taskId, hiddenTaskId: hidden.taskId, design, outsider };
}

const words = (value: string) => ({ type: "text", text: value });
const doc = (...content: unknown[]) => ({ type: "doc", content: content.length > 0 ? [{ type: "paragraph", content }] : [{ type: "paragraph" }] });

const comment = (w: BillingWorld, taskId: Id<"tasks">, over: { by?: Id<"users">; at?: number; content?: unknown } = {}) =>
  w.t.run(async (ctx) => {
    const at = over.at ?? Date.now();
    const id = await ctx.db.insert("comments", {
      taskId, orgId: ORG_ID, userId: over.by ?? w.userId, content: (over.content ?? doc(words("Hello"))) as never,
      createdAt: at, updatedAt: at,
    });
    const task = await ctx.db.get(taskId);
    await ctx.db.patch(taskId, { commentCount: task!.commentCount + 1 });
    return id;
  });

const attach = (w: BillingWorld, taskId: Id<"tasks">, commentId: Id<"comments">, fileName: string, mimeType: string) =>
  w.t.run(async (ctx) => {
    const fileId = await ctx.storage.store(new Blob([fileName], { type: mimeType }));
    await ctx.db.insert("commentAttachments", {
      commentId, taskId, orgId: ORG_ID, userId: w.userId, fileId, fileName, fileSize: 1, mimeType, createdAt: Date.now(),
    });
    return await ctx.storage.getUrl(fileId);
  });

describe("comments.latestPreview", () => {
  it("is null for a task the caller cannot read", async () => {
    const { w, taskId, hiddenTaskId, outsider } = await world();
    await comment(w, hiddenTaskId);
    expect(await asMember(w).query(api.comments.latestPreview, { taskId: hiddenTaskId })).toBeNull();
    expect(await outsider.query(api.comments.latestPreview, { taskId: hiddenTaskId })).toBeNull();
    expect(await asAdmin(w).query(api.comments.latestPreview, { taskId: hiddenTaskId })).toMatchObject({ total: 1 });
    expect(await asMember(w).query(api.comments.latestPreview, { taskId })).toEqual({ total: 0, comments: [] });
  });

  it("gives the newest ones first and counts them all", async () => {
    const { w, taskId } = await world();
    for (let i = 1; i <= PREVIEW_COMMENT_CAP + 2; i++) await comment(w, taskId, { at: i, content: doc(words(`No. ${i}`)) });
    const preview = await asMember(w).query(api.comments.latestPreview, { taskId });
    expect(preview?.total).toBe(PREVIEW_COMMENT_CAP + 2);
    expect(preview?.comments.map((c) => c.createdAt)).toEqual([8, 7, 6, 5, 4, 3]);
    expect(preview?.comments[0].text).toEqual([{ text: "No. 8", isMention: false }]);
  });

  it("marks what others wrote since the caller last looked", async () => {
    const { w, taskId } = await world();
    await comment(w, taskId, { at: 100 });
    await comment(w, taskId, { at: 200, by: w.memberId });
    await comment(w, taskId, { at: 300 });
    const unread = async () =>
      (await asMember(w).query(api.comments.latestPreview, { taskId }))?.comments.map((c) => [c.createdAt, c.isUnread]);
    // Somebody else's looking changes nothing.
    await asAdmin(w).mutation(api.comments.markSeen, { taskId, seenAt: 300 });
    expect(await unread()).toEqual([[300, true], [200, false], [100, true]]);
    await asMember(w).mutation(api.comments.markSeen, { taskId, seenAt: 100 });
    expect(await unread()).toEqual([[300, true], [200, false], [100, false]]);
    await asMember(w).mutation(api.comments.markSeen, { taskId, seenAt: 300 });
    expect(await unread()).toEqual([[300, false], [200, false], [100, false]]);
  });

  it("keeps mentions apart and cuts a long text", async () => {
    const { w, taskId } = await world();
    await comment(w, taskId, { at: 1, content: doc(words("Ask "), { type: "mention", attrs: { id: w.memberId, label: "Member" } }, words(" first")) });
    await comment(w, taskId, { at: 2, content: doc(words("word ".repeat(400))) });
    const [long, mention] = (await asAdmin(w).query(api.comments.latestPreview, { taskId }))!.comments;
    expect(mention.text).toEqual([
      { text: "Ask ", isMention: false },
      { text: "@Member", isMention: true },
      { text: " first", isMention: false },
    ]);
    expect(long.text).toHaveLength(1);
    expect(long.text[0].text).toMatch(/word…$/);
    expect(long.text[0].text.length).toBeLessThanOrEqual(321);
  });

  it("shows a comment that is only an image or only a file", async () => {
    const { w, taskId } = await world();
    const file = await comment(w, taskId, { at: 1, content: doc() });
    await attach(w, taskId, file, "brief.pdf", "application/pdf");
    const image = await comment(w, taskId, { at: 2, content: doc() });
    await attach(w, taskId, image, "notes.txt", "text/plain");
    const url = await attach(w, taskId, image, "shot.png", "image/png");
    await comment(w, taskId, { at: 3, content: { type: "doc", content: [{ type: "image", attrs: { src: "https://files.test/in.png" } }] } });
    const comments = (await asMember(w).query(api.comments.latestPreview, { taskId }))!.comments;
    expect(url).toBeTruthy();
    expect(comments.map((c) => [c.text, c.imageUrl, c.fileName])).toEqual([
      [[], "https://files.test/in.png", null],
      [[], url, "notes.txt"],
      [[], null, "brief.pdf"],
    ]);
  });

  it("says who wrote it: an agent, somebody who left, nobody any more", async () => {
    const { w, taskId } = await world();
    const [bot, left, gone] = await w.t.run(async (ctx) => {
      const user = (name: string, over = {}) =>
        ctx.db.insert("users", { name, externalId: name, createdAt: 1, updatedAt: 1, ...over });
      return [await user("Bot", { isAgent: true, imageUrl: "https://x.test/bot.png" }), await user("Left", { deletedAt: 5 }), await user("Gone")];
    });
    for (const [i, by] of [bot, left, gone].entries()) await comment(w, taskId, { at: 10 - i, by });
    await w.t.run((ctx) => ctx.db.delete(gone));
    const comments = (await asMember(w).query(api.comments.latestPreview, { taskId }))!.comments;
    expect(comments.map((c) => c.author)).toEqual([
      { name: "Bot", imageUrl: "https://x.test/bot.png", isAgent: true },
      { name: "Left", imageUrl: null, isAgent: false },
      null,
    ]);
  });
});

describe("timeEntries.taskPreview", () => {
  const log = (w: BillingWorld, taskId: Id<"tasks">, date: string, minutes: number, over: { userId?: Id<"users">; note?: string; workCategoryId?: Id<"workCategories"> } = {}) =>
    asAdmin(w).mutation(api.timeEntries.create, {
      taskId, date, durationMinutes: minutes, startedAt: Date.parse(`${date}T09:00:00Z`), ...over,
    });

  it("is null for a task the caller cannot read", async () => {
    const { w, taskId, hiddenTaskId, outsider } = await world();
    await log(w, hiddenTaskId, "2026-03-02", 60);
    expect(await asMember(w).query(api.timeEntries.taskPreview, { taskId: hiddenTaskId })).toBeNull();
    expect(await outsider.query(api.timeEntries.taskPreview, { taskId })).toBeNull();
    expect(await asMember(w).query(api.timeEntries.taskPreview, { taskId })).toEqual({ minutes: 0, count: 0, entries: [] });
  });

  it("gives an admin the task's own total and the newest entries in the list's order", async () => {
    const { w, taskId, design } = await world();
    await log(w, taskId, "2026-03-05", 10, { note: "  Later day  ", workCategoryId: design });
    for (let i = 1; i <= PREVIEW_ENTRY_CAP; i++) await log(w, taskId, "2026-03-02", 20 + i, { userId: w.memberId, note: i === 5 ? "   " : `n${i}` });
    await log(w, taskId, "2026-02-01", 100);

    const preview = await asAdmin(w).query(api.timeEntries.taskPreview, { taskId });
    const task = await w.t.run((ctx) => ctx.db.get(taskId));
    const list = await asAdmin(w).query(api.timeEntries.listByTask, { taskId });
    expect(preview?.minutes).toBe(task!.trackedMinutes);
    expect(preview?.minutes).toBe(225);
    expect(preview?.count).toBe(7);
    expect(preview?.entries.map((e) => e._id)).toEqual(list.slice(0, PREVIEW_ENTRY_CAP).map((e) => e._id));
    expect(preview?.entries[0]).toEqual({ _id: list[0]._id, date: "2026-03-05", minutes: 10, note: "Later day", category: "Design" });
    expect(preview?.entries.find((e) => e.minutes === 25)?.note).toBeNull();
    expect(preview?.entries.find((e) => e.minutes === 25)?.category).toBeNull();
  });

  it("gives a member only their own, sum and count too, and nobody a name or a rate", async () => {
    const { w, taskId } = await world();
    await log(w, taskId, "2026-03-03", 60, { note: "Admin's secret" });
    await log(w, taskId, "2026-03-02", 25, { userId: w.memberId, note: "Mine" });
    const mine = await asMember(w).query(api.timeEntries.taskPreview, { taskId });
    expect(mine).toMatchObject({ minutes: 25, count: 1, entries: [{ minutes: 25, note: "Mine" }] });
    expect(JSON.stringify(mine)).not.toContain("secret");

    const all = await asAdmin(w).query(api.timeEntries.taskPreview, { taskId });
    for (const entry of all!.entries) expect(Object.keys(entry).sort()).toEqual(["_id", "category", "date", "minutes", "note"]);
    expect(JSON.stringify(all)).not.toContain(w.memberId);
  });
});
