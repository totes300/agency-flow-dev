/// <reference types="vite/client" />
// @vitest-environment node
//
// Comments on pages (docs/prd-docs.md §5): who may read and write a thread,
// who hears of it, and that a thread stays on its words whatever happens to
// the text around them.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Transform } from "@tiptap/pm/transform";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ANCHOR_WAIT_MS, UNDO_DELETE_MS } from "../docs/comments";
import type { PlaceInput } from "../docs/pages";
import { bodyOf, editDoc, restoreVersion, versionText } from "../docs/write";
import { parseContent } from "../docs/text";
import schema from "../schema";
import { anchorsOf, nearOf } from "../../lib/docs/anchors";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";
import { connectMembers } from "./helpers/mcpConnections";

const modules = import.meta.glob("../**/*.*s");
const CLIENT = "client_grok";

type As = ReturnType<BillingWorld["t"]["withIdentity"]>;

const say = (text: string, ...people: { id: string; label: string }[]) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }, ...people.map((attrs) => ({ type: "mention", attrs }))] }],
});

/** The member is on `team`, not on `foreign`; `outsider` is an admin of another org. */
async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId: team } = await addProject(w, { teamMembers: [w.memberId] });
  const { projectId: foreign } = await addProject(w, {});
  const guestId = await w.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("users", { name: "Other", externalId: "user_other", createdAt: now, updatedAt: now });
    const beta = await ctx.db.insert("clients", { orgId: ORG_ID, name: "Beta", currency: "EUR", createdAt: now, updatedAt: now, createdBy: w.userId });
    await ctx.db.patch(foreign, { clientId: beta });
    const guest = await ctx.db.insert("users", { name: "Guest", externalId: "user_guest", createdAt: now, updatedAt: now });
    await ctx.db.insert("orgMembers", { orgId: ORG_ID, clerkUserId: "user_guest", userId: guest, role: "member", joinedAt: now });
    await connectMembers(ctx, [CLIENT]);
    return guest;
  });
  const admin = asAdmin(w);
  const page = (place: PlaceInput, title = "Plan") => admin.mutation(api.docs.pages.create, { place, title });
  return {
    ...w,
    team,
    foreign,
    guestId,
    admin,
    member: asMember(w),
    guest: w.t.withIdentity({ subject: "user_guest", tokenIdentifier: "test|user_guest", org_id: ORG_ID, org_role: "org:member" } as never),
    outsider: w.t.withIdentity({ subject: "user_other", tokenIdentifier: "test|user_other", org_id: "org_other", org_role: "org:admin" } as never),
    agent: (subject: string) => w.t.withIdentity({ subject, issuer: "https://clerk.test", client_id: CLIENT, org_id: ORG_ID }),
    page,
    docId: await page({ kind: "project", projectId: team }),
  };
}
type World = Awaited<ReturnType<typeof world>>;

const start = (as: As, docId: Id<"docs">, text = "Hello", more: { quote?: string; onImage?: boolean } = {}) =>
  as.mutation(api.docs.comments.start, { docId, content: say(text), ...more });
const reply = (as: As, threadId: Id<"docThreads">, content: unknown = say("An answer")) => as.mutation(api.docs.comments.reply, { threadId, content });
const threads = async (as: As, docId: Id<"docs">, state: "open" | "resolved" = "open") => (await as.query(api.docs.comments.list, { docId, state })).threads;
const badge = async (as: As) => (await as.query(api.notifications.unreadCount, {})).count;
const inbox = (as: As) => as.query(api.notifications.listInbox, {});
const rowsOf = (w: World, table: "docThreads" | "docComments" | "docThreadPeople" | "notifications") => w.t.run(async (ctx) => await ctx.db.query(table).take(100));

const auth = (w: World, via = false) =>
  ({ userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: null as never, ...(via ? { via: { kind: "mcp" as const, clientId: CLIENT, clientName: "Grok Bot" } } : {}) }) as const;
const write = (w: World, docId: Id<"docs">, input: { markdown?: string; edits?: { oldText: string; newText: string }[] }) =>
  w.t.run(async (ctx) => await editDoc(ctx, auth(w, true), docId, { expectedVersion: (await bodyOf(ctx, docId))!.version, ...input }));

/** What the editor does once a thread exists: puts its id on the words. */
async function anchor(as: As, docId: Id<"docs">, threadId: string, words: string) {
  const snapshot = await as.query(api.docs.sync.getSnapshot, { id: docId });
  const doc = parseContent(snapshot.content!);
  const tr = new Transform(doc);
  doc.descendants((node, pos) => {
    const at = node.isTextblock ? node.textContent.indexOf(words) : -1;
    if (at >= 0) tr.addMark(pos + 1 + at, pos + 1 + at + words.length, doc.type.schema.marks.comment.create({ threadId }));
  });
  expect(tr.steps).toHaveLength(1);
  const version = (snapshot as { version: number }).version;
  await as.mutation(api.docs.sync.submitSteps, { id: docId, version, clientId: "c", steps: tr.steps.map((s) => JSON.stringify(s.toJSON())) });
}
const wordsNow = (w: World, docId: Id<"docs">, threadId: string) =>
  w.t.run(async (ctx) => anchorsOf(parseContent((await bodyOf(ctx, docId))!.content)).get(threadId)?.words ?? null);

const upload = (w: World, userId: Id<"users">, orgId = ORG_ID) =>
  w.t.run(async (ctx) => {
    const fileId = await ctx.storage.store(new Blob(["png"]));
    await ctx.db.insert("fileUploads", { uploadId: fileId, orgId, userId, createdAt: Date.now(), storageId: fileId });
    return fileId;
  });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("who may read and write a thread (§9)", () => {
  it("nobody who cannot open the page, through any function", async () => {
    const w = await world();
    const locked = await w.page({ kind: "project", projectId: w.team });
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: locked, adminsOnly: true });
    const cases: [string, Id<"docs">, As][] = [
      ["other org", w.docId, w.outsider],
      ["not on the project", await w.page({ kind: "project", projectId: w.foreign }), w.member],
      ["admins only", locked, w.member],
      ["private", await w.page({ kind: "private" }), w.member],
    ];
    for (const [name, docId, as] of cases) {
      const { threadId, commentId } = await start(w.admin, docId, "secret");
      const refused = async (run: Promise<unknown>) => await expect(run, name).rejects.toThrow(/not found/i);
      expect(await as.query(api.docs.comments.list, { docId, state: "open" }), name).toEqual({ threads: [], more: false });
      expect(await as.query(api.docs.comments.locate, { docId, commentId }), name).toBeNull();
      expect(await as.query(api.docs.comments.notifyLevel, { docId }), name).toBe("replies");
      expect(await as.query(api.docs.comments.isMuted, { threadId }), name).toBe(false);
      await refused(start(as, docId));
      await refused(reply(as, threadId));
      await refused(as.mutation(api.docs.comments.edit, { commentId, content: say("x") }));
      await refused(as.mutation(api.docs.comments.remove, { commentId }));
      await refused(as.mutation(api.docs.comments.undoRemove, { commentId }));
      await refused(as.mutation(api.docs.comments.setResolved, { threadId, resolved: true }));
      await refused(as.mutation(api.docs.comments.react, { commentId, emoji: "👍" }));
      await refused(as.mutation(api.docs.comments.createTask, { commentId, title: "x", assigneeIds: [] }));
      await refused(as.mutation(api.docs.comments.setMuted, { threadId, muted: true }));
      await refused(as.mutation(api.docs.comments.setNotifyLevel, { docId, level: "all" }));
      await as.mutation(api.docs.comments.setUnread, { threadId, unread: true });
      expect((await rowsOf(w, "docThreadPeople")).filter((p) => (p as { threadId: string; userId: string }).threadId === threadId && (p as { userId: string }).userId !== w.userId), name).toEqual([]);
    }
  });

  it("a plain member on the project comments, answers, resolves and reopens, but changes only their own", async () => {
    const w = await world();
    const { threadId, commentId } = await start(w.member, w.docId, "From the member");
    await reply(w.admin, threadId, say("From the admin"));
    const [thread] = await threads(w.member, w.docId);
    expect(thread).toMatchObject({ id: threadId, about: "page", quote: null, resolved: false });
    expect(thread.comments.map((c) => [c.author.name, c.mine])).toEqual([["Member", true], ["Admin", false]]);
    await expect(w.member.mutation(api.docs.comments.edit, { commentId: thread.comments[1].id, content: say("x") })).rejects.toThrow("only edit your own");
    await expect(w.admin.mutation(api.docs.comments.remove, { commentId })).rejects.toThrow("only delete your own");
    await w.member.mutation(api.docs.comments.edit, { commentId, content: say("Changed") });
    expect((await threads(w.admin, w.docId))[0].comments[0]).toMatchObject({ edited: true });
    await w.member.mutation(api.docs.comments.setResolved, { threadId, resolved: true });
    expect(await threads(w.admin, w.docId)).toEqual([]);
    expect(await w.admin.query(api.docs.comments.locate, { docId: w.docId, commentId })).toEqual({ threadId, resolved: true, aboutPage: true });
    await w.member.mutation(api.docs.comments.setResolved, { threadId, resolved: false });
    expect(await threads(w.admin, w.docId)).toHaveLength(1);
    // An answer opens it again.
    await w.member.mutation(api.docs.comments.setResolved, { threadId, resolved: true });
    await reply(w.admin, threadId);
    expect(await threads(w.admin, w.docId, "resolved")).toEqual([]);
  });

  it("who loses the page loses its threads, notifications and images; who gets it back sees them", async () => {
    const w = await world();
    const fileId = await upload(w, w.userId);
    const { threadId, commentId } = await w.admin.mutation(api.docs.comments.start, {
      docId: w.docId,
      content: say("Look ", { id: w.memberId, label: "Member" }),
      image: { fileId, fileName: "a.png", mimeType: "image/png" },
    });
    expect((await threads(w.member, w.docId))[0].comments[0].image).toMatchObject({ name: "a.png", size: 3 });
    expect([await badge(w.member), (await inbox(w.member)).length]).toEqual([1, 1]);
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: w.docId, adminsOnly: true });
    expect(await threads(w.member, w.docId)).toEqual([]);
    expect(await w.member.query(api.docs.comments.locate, { docId: w.docId, commentId })).toBeNull();
    expect([await badge(w.member), await inbox(w.member)]).toEqual([0, []]);
    // Follows the thread, but is not told while the page is closed to them.
    await reply(w.admin, threadId);
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: w.docId, adminsOnly: false });
    expect([await badge(w.member), (await inbox(w.member)).length]).toEqual([1, 1]);
  });

  it("a page that was private opens without what was settled in private", async () => {
    const w = await world();
    const docId = await w.page({ kind: "private" });
    await write(w, docId, { markdown: "Launch in May." });
    const settled = await start(w.admin, docId, "settled");
    await w.admin.mutation(api.docs.comments.setResolved, { threadId: settled.threadId, resolved: true });
    const gone = await start(w.admin, docId, "about gone words", { quote: "secret words" });
    const stays = await start(w.admin, docId, "about May", { quote: "May" });
    await anchor(w.admin, docId, stays.threadId, "May");
    vi.advanceTimersByTime(1000);
    await w.admin.mutation(api.docs.pages.move, { docId, place: { kind: "company" }, confirmWider: true });
    expect((await threads(w.member, docId)).map((t) => [t.id, t.quote])).toEqual([[stays.threadId, null]]);
    expect(await threads(w.member, docId, "resolved")).toEqual([]);
    expect(await w.member.query(api.docs.comments.locate, { docId, commentId: gone.commentId })).toBeNull();
    expect((await threads(w.admin, docId)).map((t) => t.id)).toContain(gone.threadId);
  });

  it("an archived page shows its comments and takes no new ones", async () => {
    const w = await world();
    const { threadId } = await start(w.admin, w.docId);
    await w.admin.mutation(api.docs.pages.archive, { docId: w.docId });
    expect(await threads(w.member, w.docId)).toHaveLength(1);
    await expect(reply(w.member, threadId)).rejects.toThrow();
    await expect(start(w.member, w.docId)).rejects.toThrow();
  });
});

describe("a thread its reader may not see stays out of the Inbox too", () => {
  it("settled and changed behind a lock: no row, no badge, nothing over MCP", async () => {
    const w = await world();
    const { threadId, commentId } = await start(w.admin, w.docId, "Look", { quote: "words" });
    await w.admin.mutation(api.docs.comments.edit, { commentId, content: say("Look ", { id: w.memberId, label: "Member" }) });
    expect(await badge(w.member)).toBe(1);
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: w.docId, adminsOnly: true });
    await w.admin.mutation(api.docs.comments.edit, { commentId, content: say("SECRET 50k") });
    await w.admin.mutation(api.docs.comments.setResolved, { threadId, resolved: true });
    vi.advanceTimersByTime(1000);
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: w.docId, adminsOnly: false });
    expect(await threads(w.member, w.docId, "resolved")).toEqual([]);
    expect([await badge(w.member), await inbox(w.member)]).toEqual([0, []]);
    expect(JSON.stringify(await w.agent("user_member").query(api.mcp.fetch.inbox, { includeRead: true, limit: 20, now: Date.now() }))).not.toContain("SECRET");
  });

  it("a mention in such a thread tells nobody, and says so", async () => {
    const w = await world();
    const docId = await w.page({ kind: "private" });
    const { threadId } = await start(w.admin, docId, "Old", { quote: "gone words" });
    vi.advanceTimersByTime(1000);
    await w.admin.mutation(api.docs.pages.move, { docId, place: { kind: "project", projectId: w.team }, confirmWider: true } as never);
    const { missed } = await reply(w.admin, threadId, say("And you ", { id: w.memberId, label: "Member" }));
    expect(missed).toHaveLength(1);
    expect(await badge(w.member)).toBe(0);
  });

  it("the badge counts what the Inbox lists, not older rows of a lost page", async () => {
    const w = await world();
    const locked = await w.page({ kind: "project", projectId: w.team });
    const { threadId, commentId } = await start(w.admin, locked);
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 100; i += 1) {
        await ctx.db.insert("notifications", { orgId: ORG_ID, recipientId: w.memberId, actorId: w.userId, type: "comment", docId: locked, docThreadId: threadId, docCommentId: commentId, previewText: "x", inboxState: "unread", createdAt: 1 + i, updatedAt: 1 });
      }
    });
    await w.admin.mutation(api.docs.pages.setAdminsOnly, { docId: locked, adminsOnly: true });
    await w.admin.mutation(api.docs.comments.start, { docId: w.docId, content: say("Hi ", { id: w.memberId, label: "Member" }) });
    expect([await badge(w.member), (await inbox(w.member)).length]).toEqual([1, 1]);
  });
});

describe("a page with very many comments still opens", () => {
  it("a list stops after so many and says there are more; a comment is measured in bytes", async () => {
    const w = await world();
    const ids: Id<"docThreads">[] = [];
    for (let i = 0; i < 4; i += 1) ids.push((await start(w.admin, w.docId, `T${i}`)).threadId);
    await w.t.run(async (ctx) => {
      for (const threadId of ids) {
        for (let i = 0; i < 199; i += 1) {
          await ctx.db.insert("docComments", { orgId: ORG_ID, docId: w.docId, threadId, userId: w.userId, content: JSON.stringify(say("x")), reactions: [], createdAt: 1 });
        }
      }
    });
    const list = await w.admin.query(api.docs.comments.list, { docId: w.docId, state: "open" });
    expect([list.threads.length, list.more]).toEqual([3, true]);
    await expect(start(w.admin, w.docId, "日".repeat(6000))).rejects.toThrow("too long");
    await start(w.admin, w.docId, "x".repeat(6000));
  });
});

describe("who hears of it (§3, §5)", () => {
  const types = async (as: As) => (await inbox(as)).map((r) => r.type);

  it("mentions, followers and who asked for all, never the writer or someone without the page", async () => {
    const w = await world();
    const { threadId, missed } = await w.admin.mutation(api.docs.comments.start, {
      docId: w.docId,
      content: say("See ", { id: w.memberId, label: "Member" }, { id: w.guestId, label: "Guest" }),
    });
    expect([await types(w.member), await types(w.guest), await types(w.admin)]).toEqual([["mention_comment"], [], []]);
    expect(missed).toEqual(["Guest"]);
    // The mention made the member follow; an answer reaches the author of the page.
    await reply(w.member, threadId);
    expect([(await types(w.member)).length, await types(w.admin)]).toEqual([1, ["comment_reply"]]);
    expect((await inbox(w.admin))[0]).toMatchObject({ taskId: null, page: { docId: w.docId, title: "Plan", threadId }, previewText: "An answer" });
    await reply(w.admin, threadId);
    expect(await types(w.member)).toEqual(["comment_reply", "mention_comment"]);
  });

  it("the page's author hears of every comment, others after asking", async () => {
    const w = await world();
    expect([await w.admin.query(api.docs.comments.notifyLevel, { docId: w.docId }), await w.member.query(api.docs.comments.notifyLevel, { docId: w.docId })]).toEqual(["all", "replies"]);
    await start(w.member, w.docId);
    expect([await types(w.admin), await types(w.member)]).toEqual([["comment"], []]);
    await w.admin.mutation(api.docs.comments.setNotifyLevel, { docId: w.docId, level: "replies" });
    await start(w.member, w.docId);
    expect((await types(w.admin)).length).toBe(1);
    await w.member.mutation(api.docs.comments.setNotifyLevel, { docId: w.docId, level: "all" });
    await start(w.admin, w.docId);
    expect(await types(w.member)).toEqual(["comment"]);
  });

  it("a muted thread reaches its reader only with a mention", async () => {
    const w = await world();
    const { threadId } = await start(w.member, w.docId);
    await w.member.mutation(api.docs.comments.setMuted, { threadId, muted: true });
    await reply(w.admin, threadId);
    expect(await types(w.member)).toEqual([]);
    expect((await threads(w.member, w.docId))[0]).toMatchObject({ unread: false, muted: true });
    await reply(w.admin, threadId, say("But ", { id: w.memberId, label: "Member" }));
    expect(await types(w.member)).toEqual(["mention_comment"]);
  });

  it("opening reads the thread and its Inbox rows; it can be marked unread again", async () => {
    const w = await world();
    const { threadId } = await start(w.member, w.docId);
    expect((await threads(w.admin, w.docId))[0].unread).toBe(true);
    await w.admin.mutation(api.docs.comments.setUnread, { threadId, unread: false });
    expect([(await threads(w.admin, w.docId))[0].unread, await badge(w.admin)]).toEqual([false, 0]);
    await w.admin.mutation(api.docs.comments.setUnread, { threadId, unread: true });
    expect((await threads(w.admin, w.docId))[0].unread).toBe(true);
  });

  it("an edit tells only the newly mentioned", async () => {
    const w = await world();
    const { commentId } = await start(w.admin, w.docId);
    const content = say("Now ", { id: w.memberId, label: "Member" });
    await w.admin.mutation(api.docs.comments.edit, { commentId, content });
    await w.admin.mutation(api.docs.comments.edit, { commentId, content: say("Again ", { id: w.memberId, label: "Member" }) });
    expect(await types(w.member)).toEqual(["mention_comment"]);
  });
});

describe("what a comment holds", () => {
  it("refuses an empty one, foreign files, files that are no image and one image twice", async () => {
    const w = await world();
    const post = (as: As, image?: { fileId: Id<"_storage">; fileName: string; mimeType: string }, content: unknown = { type: "doc", content: [{ type: "paragraph" }] }) =>
      as.mutation(api.docs.comments.start, { docId: w.docId, content, image });
    const png = (fileId: Id<"_storage">) => ({ fileId, fileName: "a.png", mimeType: "image/png" });
    await expect(post(w.admin)).rejects.toThrow("Write something first");
    await expect(post(w.admin, undefined, { type: "doc", content: [{ type: "nothing" }] })).rejects.toThrow();
    const mine = await upload(w, w.userId);
    await expect(post(w.member, png(mine))).rejects.toThrow("Upload not found");
    await expect(post(w.admin, { fileId: mine, fileName: "a.pdf", mimeType: "application/pdf" })).rejects.toThrow("image only");
    await post(w.admin, png(mine));
    await expect(post(w.admin, png(mine))).rejects.toThrow("already attached");
  });

  it("reactions toggle per person; the task is made once, in the page's project", async () => {
    const w = await world();
    const { commentId } = await start(w.admin, w.docId, "Order the photos");
    const react = (as: As) => as.mutation(api.docs.comments.react, { commentId, emoji: "👍" });
    await react(w.admin);
    await react(w.member);
    expect((await threads(w.member, w.docId))[0].comments[0].reactions).toMatchObject([{ emoji: "👍", count: 2 }]);
    await react(w.member);
    expect((await threads(w.member, w.docId))[0].comments[0].reactions).toMatchObject([{ emoji: "👍", count: 1 }]);
    const make = (as: As) => as.mutation(api.docs.comments.createTask, { commentId, title: "Order the photos", assigneeIds: [w.memberId], dueDate: "2027-01-05" });
    const taskId = await make(w.member);
    expect(await make(w.admin)).toBe(taskId);
    expect(await w.t.run((ctx) => ctx.db.get(taskId))).toMatchObject({ projectId: w.team, assigneeIds: [w.memberId], dueDate: "2027-01-05" });
    expect((await threads(w.admin, w.docId))[0].comments[0].task).toMatchObject({ id: taskId, closed: false });
  });
});

describe("deleting and Undo", () => {
  it("a deleted answer or thread comes back within ten minutes, then the rows, notifications and the image go", async () => {
    const w = await world();
    const fileId = await upload(w, w.memberId);
    const { threadId, commentId } = await w.member.mutation(api.docs.comments.start, { docId: w.docId, content: say("Hi"), image: { fileId, fileName: "a.png", mimeType: "image/png" } });
    const { commentId: answer } = await reply(w.member, threadId);
    expect(await badge(w.admin)).toBe(2);
    await w.member.mutation(api.docs.comments.remove, { commentId: answer });
    expect((await threads(w.admin, w.docId))[0].comments).toHaveLength(1);
    await w.member.mutation(api.docs.comments.undoRemove, { commentId: answer });
    expect(await w.member.mutation(api.docs.comments.remove, { commentId })).toEqual({ thread: true });
    expect([await threads(w.admin, w.docId), await badge(w.admin)]).toEqual([[], 0]);
    await expect(reply(w.admin, threadId)).rejects.toThrow("Comment not found");
    await w.member.mutation(api.docs.comments.undoRemove, { commentId });
    expect((await threads(w.admin, w.docId))[0].comments).toHaveLength(2);
    await w.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(UNDO_DELETE_MS + 1));
    expect((await threads(w.admin, w.docId))[0].comments).toHaveLength(2);
    await w.member.mutation(api.docs.comments.remove, { commentId });
    await w.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(UNDO_DELETE_MS + 1));
    for (const table of ["docThreads", "docComments", "docThreadPeople", "notifications"] as const) expect(await rowsOf(w, table), table).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.system.get("_storage", fileId))).toBeNull();
    await expect(w.member.mutation(api.docs.comments.undoRemove, { commentId })).rejects.toThrow("Comment not found");
  });
});

describe("deleting a reply and then its thread", () => {
  it("the reply's end does not take the thread, which can still be brought back", async () => {
    const w = await world();
    const { threadId, commentId } = await start(w.admin, w.docId);
    const { commentId: answer } = await reply(w.admin, threadId);
    await reply(w.member, threadId, say("Mine"));
    await w.admin.mutation(api.docs.comments.remove, { commentId: answer });
    vi.advanceTimersByTime(UNDO_DELETE_MS - 5000);
    await w.admin.mutation(api.docs.comments.remove, { commentId });
    vi.advanceTimersByTime(6000);
    await w.t.finishInProgressScheduledFunctions();
    await w.admin.mutation(api.docs.comments.undoRemove, { commentId });
    expect((await threads(w.admin, w.docId))[0].comments).toHaveLength(2);
  });
});

describe("a new thread whose editor left before the answer", () => {
  const later = (w: World) => w.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(ANCHOR_WAIT_MS + 1));
  const text = "June is late.\n\nWe stay until June.";
  const textOf = async (w: World) => parseContent(await w.t.run(async (ctx) => (await bodyOf(ctx, w.docId))!.content));
  /** The words as the editor has them now, from `from`. */
  const begin = async (w: World, from: number, quote = "June") => {
    const near = nearOf(await textOf(w), { from, to: from + quote.length });
    return await w.admin.mutation(api.docs.comments.start, { docId: w.docId, content: say("Sure?"), quote, near });
  };
  const placeOf = async (w: World, threadId: string) => anchorsOf(await textOf(w)).get(threadId);

  it("gets its words from the server, the ones with the same text around", async () => {
    const w = await world();
    await write(w, w.docId, { markdown: text });
    const { threadId } = await begin(w, 30);
    await later(w);
    expect(await placeOf(w, threadId)).toMatchObject({ words: "June", ranges: [{ from: 30, to: 34 }] });
  });

  it("finds them also when the text moved or changed on one side", async () => {
    const w = await world();
    await write(w, w.docId, { markdown: "June is late.\n\nWe stay on the current hosting until June." });
    const { threadId } = await begin(w, 52);
    await write(w, w.docId, { edits: [{ oldText: "June is late.", newText: "It is late, sorry." }, { oldText: "until June.", newText: "until June, or July." }] });
    await later(w);
    expect(await wordsNow(w, w.docId, threadId)).toBe("June");
  });

  it.each([
    ["the words were deleted", text, 30, { oldText: "We stay until June.", newText: "We go." }],
    ["their paragraph was deleted", "Budget is due June.\n\nThe launch is June.", 15, { oldText: "Budget is due June.\n\n", newText: "" }],
  ])("has no place when %s, never the same words elsewhere", async (_, markdown, from, edit) => {
    const w = await world();
    await write(w, w.docId, { markdown });
    const { threadId } = await begin(w, from);
    await write(w, w.docId, { edits: [edit] });
    await later(w);
    expect(await placeOf(w, threadId)).toBeUndefined();
  });

  it("finds its image by the address, and no other one", async () => {
    const w = await world();
    const src = (name: string) => `https://example.com/${name}.png`;
    /** What the editor does with a new image: it stands before all the rest. */
    const insert = async (name: string) => {
      const snapshot = await w.admin.query(api.docs.sync.getSnapshot, { id: w.docId });
      const doc = parseContent(snapshot.content!);
      const tr = new Transform(doc).insert(0, doc.type.schema.nodes.image.create({ src: src(name) }));
      const version = (snapshot as { version: number }).version;
      await w.admin.mutation(api.docs.sync.submitSteps, { id: w.docId, version, clientId: "c", steps: tr.steps.map((step) => JSON.stringify(step.toJSON())) });
    };
    await insert("two");
    const start = (name: string) => w.admin.mutation(api.docs.comments.start, { docId: w.docId, content: say("Bigger?"), onImage: true, src: src(name) });
    const two = await start("two");
    const gone = await start("gone");
    await insert("one");
    await later(w);
    const now = await textOf(w);
    const at = anchorsOf(now).get(two.threadId)!;
    expect(now.nodeAt(at.ranges[0].from)?.attrs.src).toBe(src("two"));
    expect(anchorsOf(now).has(gone.threadId)).toBe(false);
  });

  it("is left alone when the editor did it, also when the words were deleted since", async () => {
    const w = await world();
    await write(w, w.docId, { markdown: text });
    const { threadId } = await begin(w, 30);
    await anchor(w.admin, w.docId, threadId, "until June");
    await write(w, w.docId, { edits: [{ oldText: "We stay until June.", newText: "We go." }] });
    await later(w);
    expect(await wordsNow(w, w.docId, threadId)).toBeNull();
  });
});

describe("a thread stays on its words (§10)", () => {
  async function anchored() {
    const w = await world();
    await write(w, w.docId, { markdown: "Launch on March 12.\n\nLaura sends the stock photos." });
    await write(w, w.docId, { edits: [{ oldText: "Laura", newText: "Laura from Acme" }] });
    const { threadId, commentId } = await start(w.admin, w.docId, "Sure?", { quote: "stock photos" });
    await anchor(w.admin, w.docId, threadId, "stock photos");
    return { ...w, threadId, commentId };
  }

  it("through an agent's edit and a whole-text write; gone words leave the thread", async () => {
    const w = await anchored();
    await write(w, w.docId, { edits: [{ oldText: "March 12", newText: "March 19" }] });
    expect(await wordsNow(w, w.docId, w.threadId)).toBe("stock photos");
    await write(w, w.docId, { markdown: "# Plan\n\nAnna, not Laura, sends the stock photos.\n\nLaunch later." });
    expect(await wordsNow(w, w.docId, w.threadId)).toBe("stock photos");
    await write(w, w.docId, { markdown: "Nothing is left." });
    expect(await wordsNow(w, w.docId, w.threadId)).toBeNull();
    expect((await threads(w.member, w.docId))[0]).toMatchObject({ id: w.threadId, quote: "stock photos", about: "text" });
  });

  it("while somebody else types: marks and typing meet on the server", async () => {
    const w = await anchored();
    const second = await start(w.member, w.docId, "When?", { quote: "March 12" });
    const snapshot = (await w.admin.query(api.docs.sync.getSnapshot, { id: w.docId })) as { content: string; version: number };
    // The member's mark goes first; the admin's typing, from the old version, is sent back to be rebased.
    await anchor(w.member, w.docId, second.threadId, "March 12");
    const typing = new Transform(parseContent(snapshot.content)).insert(1, parseContent(snapshot.content).type.schema.text("We "));
    const sent = await w.admin.mutation(api.docs.sync.submitSteps, { id: w.docId, version: snapshot.version, clientId: "a", steps: typing.steps.map((s) => JSON.stringify(s.toJSON())) });
    expect(sent.status).toBe("needs-rebase");
    await w.admin.mutation(api.docs.sync.submitSteps, { id: w.docId, version: snapshot.version + 1, clientId: "a", steps: typing.steps.map((s) => JSON.stringify(s.toJSON())) });
    expect(await wordsNow(w, w.docId, second.threadId)).toBe("March 12");
    expect(await wordsNow(w, w.docId, w.threadId)).toBe("stock photos");
  });

  it("through a move and a restored version; a copy starts without threads", async () => {
    const w = await anchored();
    const copy = await w.admin.mutation(api.docs.pages.duplicate, { docId: w.docId });
    expect(await threads(w.admin, copy)).toEqual([]);
    expect(await wordsNow(w, copy, w.threadId)).toBeNull();
    await w.admin.mutation(api.docs.pages.move, { docId: w.docId, place: { kind: "company" }, confirmWider: true });
    expect((await threads(w.guest, w.docId)).map((t) => t.id)).toEqual([w.threadId]);
    // To a version from before the thread.
    await w.t.run(async (ctx) => {
      for (const version of await ctx.db.query("docVersions").take(20)) {
        if (version.docId !== w.docId) continue;
        const text = await versionText(ctx, version._id);
        if (text.includes("stock photos") && !text.includes(w.threadId)) return await restoreVersion(ctx, auth(w), version._id);
      }
      throw new Error("no such version");
    });
    expect(await wordsNow(w, w.docId, w.threadId)).toBe("stock photos");
  });
});

describe("over MCP by ref (§8)", () => {
  const save = async (as: As, items: Record<string, unknown>[]) => (await as.mutation(api.mcp.write.saveComments, { items: items as never, clientName: "Grok Bot" })).items;
  const fetchRef = async (as: As, ref: string) => (await as.query(api.mcp.fetch.records, { refs: [ref], include: [], now: Date.now() })).results[0];

  it("an agent reads the threads of a page, answers in one, edits, deletes and reads its Inbox", async () => {
    const w = await world();
    const admin = w.agent("user_admin");
    const { commentId, threadId } = await start(w.member, w.docId, "Is this right?", { quote: "gone words" });
    const page = await fetchRef(admin, w.docId);
    if (!page.ok || page.record.type !== "doc") throw new Error("no page");
    expect(page.record.threads.rows).toMatchObject([{ about: "text", words: "gone words", gone: true, comments: [{ id: commentId, author: "Member", text: "Is this right?" }] }]);

    const [answer] = await save(admin, [{ replyTo: commentId, body: "**Yes**, it is" }]);
    expect(answer).toMatchObject({ task: "Plan", docId: w.docId, action: "created" });
    const [thread] = await threads(w.member, w.docId);
    expect(thread.id).toBe(threadId);
    expect(thread.comments[1]).toMatchObject({ via: "Grok Bot", author: { name: "Admin" } });
    expect((await inbox(w.member))[0]).toMatchObject({ type: "comment_reply" });

    const [about] = await save(admin, [{ task: w.docId, body: "About the page" }]);
    expect((await threads(w.member, w.docId)).find((t) => t.comments[0].id === about.commentId)).toMatchObject({ about: "page" });
    expect((await save(admin, [{ ref: about.commentId, body: "Changed" }]))[0].action).toBe("updated");
    const one = await fetchRef(admin, `https://app.test/docs/${w.docId}?comment=${commentId}`);
    expect(one.ok && one.record.type === "doc_comment" && one.record.thread.comments.map((c) => c.text)).toEqual(["Is this right?", "**Yes**, it is"]);

    const member = w.agent("user_member");
    const mail = () => member.query(api.mcp.fetch.inbox, { limit: 10, includeRead: false, now: Date.now() });
    expect(await mail()).toMatchObject({ unreadCount: 1, items: [{ task: null, page: { id: w.docId, title: "Plan" }, commentId: answer.commentId, text: { text: "**Yes**, it is" } }] });
    const read = await member.mutation(api.mcp.write.markRead, { refs: [answer.commentId as string] });
    expect(read.items[0]).toMatchObject({ type: "thread", label: "Plan", action: "marked_read" });
    expect((await mail()).items).toEqual([]);
    await admin.mutation(api.mcp.write.remove, { refs: [about.commentId as string] });
    expect(await threads(w.member, w.docId)).toHaveLength(1);
  });

  it("refuses pages and comments the caller may not see, other people's comments and threads of another page", async () => {
    const w = await world();
    const locked = await w.page({ kind: "private" });
    const secret = await start(w.admin, locked, "secret");
    const member = w.agent("user_member");
    for (const ref of [locked, secret.commentId]) {
      expect(await fetchRef(member, ref)).toMatchObject({ ok: false });
      await expect(save(member, [{ task: ref, body: "x" }])).rejects.toThrow(/not found/i);
      await expect(save(member, [{ replyTo: ref, body: "x" }])).rejects.toThrow(/not found/i);
    }
    const open = await start(w.admin, w.docId);
    await expect(save(member, [{ ref: open.commentId, body: "x" }])).rejects.toThrow("only edit your own");
    const other = await w.page({ kind: "company" });
    await expect(save(member, [{ task: other, replyTo: open.commentId, body: "x" }])).rejects.toThrow("same page");
    await expect(save(member, [{ body: "x" }])).rejects.toThrow("task (a task or page) is required");
  });
});

describe("runs of agents on a page", () => {
  /** A coworker with a run in a thread, or (without one) on the text of the page. */
  const runOn = (w: World, docId: Id<"docs">, thread?: { threadId: Id<"docThreads">; commentId: Id<"docComments"> }) =>
    w.t.run(async (ctx) => {
      const now = Date.now();
      const userId = await ctx.db.insert("users", { name: "Grok Bot", externalId: `agent_${now}`, isAgent: true, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId: ORG_ID, clerkUserId: `agent_${now}`, userId, role: "admin", joinedAt: now });
      const agentId = await ctx.db.insert("coworkers", { orgId: ORG_ID, userId, worksFor: w.userId, createdBy: w.userId, createdAt: now, updatedAt: now });
      const runId = await ctx.db.insert("coworkerRuns", {
        orgId: ORG_ID, agentId, userId, askedBy: w.userId, kind: "question", docId, docThreadId: thread?.threadId, state: "asking", active: true,
        steps: [], currentStep: 0, questionDocCommentId: thread?.commentId, options: ["A", "B"], lastSignAt: now, createdAt: now,
      });
      return { runId, userId };
    });
  const seen = async (as: As, docId: Id<"docs">) => (await as.query(api.agents.runs.forDoc, { docId })).map((run) => run.id);

  it("nobody who cannot open the page sees or stops one, in a thread or on the text", async () => {
    const w = await world();
    const cases: [string, Id<"docs">, As][] = [
      ["other org", w.docId, w.outsider],
      ["not on the project", await w.page({ kind: "project", projectId: w.foreign }), w.member],
      ["private", await w.page({ kind: "private" }), w.member],
    ];
    for (const [name, docId, as] of cases) {
      const inThread = await runOn(w, docId, await start(w.admin, docId));
      vi.advanceTimersByTime(1);
      const onText = await runOn(w, docId);
      expect(await seen(w.admin, docId), name).toEqual([onText.runId, inThread.runId]);
      expect(await seen(as, docId), name).toEqual([]);
      for (const { runId } of [inThread, onText]) await expect(as.mutation(api.agents.runs.stop, { runId }), name).rejects.toThrow("Run not found");
    }
  });

  it("a thread from when the page was private keeps its run to itself", async () => {
    const w = await world();
    const docId = await w.page({ kind: "private" });
    const thread = await start(w.admin, docId, "secret", { quote: "words that are gone" });
    const { runId } = await runOn(w, docId, thread);
    vi.advanceTimersByTime(1000);
    await w.admin.mutation(api.docs.pages.move, { docId, place: { kind: "company" }, confirmWider: true });
    expect(await threads(w.member, docId)).toEqual([]);
    expect(await seen(w.member, docId)).toEqual([]);
    expect(await seen(w.admin, docId)).toEqual([runId]);
  });

  it("a run asked in the text while the page was private or locked stays with who could see it, and who asked", async () => {
    const w = await world();
    const stop = (as: As, runId: Id<"coworkerRuns">) => as.mutation(api.agents.runs.stop, { runId });
    const docId = await w.page({ kind: "private" });
    const { runId: before } = await runOn(w, docId);
    vi.advanceTimersByTime(1000);
    await w.admin.mutation(api.docs.pages.move, { docId, place: { kind: "company" }, confirmWider: true });
    vi.advanceTimersByTime(1000);
    const { runId: after } = await runOn(w, docId);
    expect(await seen(w.admin, docId)).toEqual([after, before]);
    expect(await seen(w.member, docId)).toEqual([after]);
    expect((await w.member.query(api.agents.runs.active, {})).map((run) => run.id)).toEqual([after]);
    await expect(stop(w.member, before)).rejects.toThrow("Run not found");
    await w.t.run((ctx) => ctx.db.patch(before, { state: "not_reached" }));
    await expect(w.member.mutation(api.agents.runs.retry, { runId: before })).rejects.toThrow("Run not found");
    await w.t.run((ctx) => ctx.db.patch(before, { state: "asking", askedBy: w.memberId }));
    expect(await seen(w.member, docId)).toEqual([after, before]);
    expect(await seen(w.guest, docId)).toEqual([after]);
    expect(await stop(w.member, before)).toBe(true);
    // It had ended: the click stopped nothing.
    expect(await stop(w.member, before)).toBe(false);

    const locked = await w.page({ kind: "company" });
    const { runId } = await runOn(w, locked);
    vi.advanceTimersByTime(1000);
    await w.t.run((ctx) => ctx.db.patch(locked, { lockedUntil: Date.now() }));
    expect(await seen(w.admin, locked)).toEqual([runId]);
    expect(await seen(w.member, locked)).toEqual([]);
  });

  it("a thread open when the page opened to more people stays theirs once it is resolved; one settled before does not", async () => {
    const w = await world();
    const docId = await w.page({ kind: "company" });
    const before = await start(w.admin, docId);
    await w.admin.mutation(api.docs.comments.setResolved, { threadId: before.threadId, resolved: true });
    const open = await start(w.member, docId);
    vi.advanceTimersByTime(1000);
    await w.t.run((ctx) => ctx.db.patch(docId, { lockedUntil: Date.now() }));
    vi.advanceTimersByTime(1000);
    await w.member.mutation(api.docs.comments.setResolved, { threadId: open.threadId, resolved: true });
    expect((await threads(w.member, docId, "resolved")).map((t) => t.id)).toEqual([open.threadId]);
    await w.member.mutation(api.docs.comments.setResolved, { threadId: open.threadId, resolved: false });
  });

  it("one thread by its id, for who may see it", async () => {
    const w = await world();
    const { threadId } = await start(w.admin, w.docId);
    await w.admin.mutation(api.docs.comments.setResolved, { threadId, resolved: true });
    const one = (as: As) => as.query(api.docs.comments.one, { threadId });
    expect(await one(w.member)).toEqual((await threads(w.member, w.docId, "resolved"))[0]);
    expect(await one(w.guest)).toBeNull();
    expect(await one(w.outsider)).toBeNull();
  });

  it("the list says who is an agent", async () => {
    const w = await world();
    const thread = await start(w.member, w.docId);
    const { userId } = await runOn(w, w.docId, thread);
    const { commentId } = await reply(w.admin, thread.threadId);
    await w.t.run((ctx) => ctx.db.patch(commentId, { userId }));
    expect((await threads(w.member, w.docId))[0].comments.map((c) => [c.author.name, c.author.isAgent])).toEqual([[expect.any(String), false], ["Grok Bot", true]]);
  });
});
