/// <reference types="vite/client" />
// @vitest-environment node
//
// Finding words in the client's emails (docs/plan-client-emails-build.md §3):
// in the threads of a task, in one thread, under "Calls and emails" and in the
// search of everything; and that nobody finds what they may not open.
//
// The search of convex-test is an imitation. It splits a text at spaces only
// and completes every word; it gives rows in the order they were made, not by
// relevance; and it has no limit of 1,024 rows. So the longest word of a phrase
// asked for here stands at the start of a word between spaces. That the real
// index finds "nora@bakery.test" by "bakery" was tried on a real backend.
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import schema from "../schema";
import type { DocPlace } from "../docs/access";
import type { MailInput } from "../docs/mail/identity";
import { storeEmails } from "../docs/mail/store";
import { archiveDoc, createDoc, ensureCallsPage, moveDoc, restoreDoc, saveOutside, setAdminsOnly } from "../docs/write";
import { markdownToTiptap } from "../../lib/mcp/markdown-tiptap";
import { docSchema } from "../../lib/docs/schema";
import { connectMembers } from "./helpers/mcpConnections";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");
afterEach(() => void vi.useRealTimers());

const NORA = "Nora Field <nora@bakery.test>";
const BO = "Bo Lind <bo@bakery.test>";
const AT = Date.parse("2025-12-01T09:00:00Z");
const HOUR = 3_600_000;

async function world() {
  const w = await billingWorld(convexTest({ schema, modules } as never));
  const { projectId: team, taskId } = await addProject(w, { teamMembers: [w.memberId] });
  const { projectId: foreign } = await addProject(w, {});
  await w.t.run(async (ctx) => {
    await ctx.db.insert("taskAssignees", { orgId: ORG_ID, taskId, userId: w.memberId, assignedAt: AT, assignedBy: w.userId });
    await ctx.db.insert("users", { name: "Other", externalId: "user_other", createdAt: AT, updatedAt: AT });
    await connectMembers(ctx, ["client_x"]);
    // The fake search reads the field of every row; the real one passes over rows without it.
    for (const task of await ctx.db.query("tasks").collect()) await ctx.db.patch(task._id, { searchText: task.title });
  });
  const auth = { userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: null as never } as AuthContext;
  const other = w.t.withIdentity({ subject: "user_other", tokenIdentifier: "test|user_other", org_id: "org_other", org_role: "org:admin" } as never);
  const callsOf = (projectId: Id<"projects">) => w.t.run((ctx) => ensureCallsPage(ctx, auth, { kind: "project", projectId }));
  return { ...w, t: w.t as TestConvex<typeof schema>, auth, team, foreign, taskId, other, callsOf };
}
type World = Awaited<ReturnType<typeof world>>;
type Reader = Pick<World["other"], "query">;

const mail = (text: string, more: Partial<MailInput> = {}): MailInput => ({ from: NORA, at: AT, text, ...more });
/** Emails an hour apart. */
const mails = (...texts: string[]) => texts.map((text, i) => mail(text, { at: AT + i * HOUR }));

async function thread(w: World, title: string, emails: MailInput[], place: DocPlace = { kind: "project", projectId: w.team }) {
  return await w.t.run(async (ctx) => {
    const parentDocId = place.kind === "project" ? await ensureCallsPage(ctx, w.auth, place) : undefined;
    const docId = await createDoc(ctx, w.auth, { place, parentDocId, title });
    for (let i = 0; i < emails.length; i += 50) await storeEmails(ctx, w.auth, (await ctx.db.get(docId))!, emails.slice(i, i + 50));
    return docId;
  });
}
/** The words of the first email again, as if its thread had so many. */
const repeatWords = (w: World, times: number) =>
  w.t.run(async (ctx) => {
    const { orgId, docId, messageId, audience, scope, text } = (await ctx.db.query("docMessageWords").first())!;
    for (let i = 0; i < times; i += 1) await ctx.db.insert("docMessageWords", { orgId, docId, messageId, audience, scope, text });
  });
const link = (w: World, docId: Id<"docs">) => w.t.run((ctx) => ctx.db.insert("docTasks", { orgId: ORG_ID, docId, taskId: w.taskId, createdBy: w.userId, createdAt: AT }));
async function call(w: World, title: string, at: number, transcript: string) {
  return await w.t.run(async (ctx) => {
    const place = { kind: "project" as const, projectId: w.team };
    const docId = await createDoc(ctx, w.auth, { place, parentDocId: await ensureCallsPage(ctx, w.auth, place), title });
    const summary = docSchema().nodeFromJSON(markdownToTiptap("We talked about the oven."));
    await saveOutside(ctx, w.auth, docId, { call: { source: "Granola", at }, synced: summary, transcript });
    return docId;
  });
}

const find = (as: Reader, where: { docId: Id<"docs"> } | { taskId: Id<"tasks"> }, text: string) => as.query(api.docs.mail.queries.find, { where, text });
const searchCalls = (as: Reader, docId: Id<"docs">, text: string) => as.query(api.docs.mail.queries.searchCalls, { docId, text });
const everything = (as: Reader, query: string) => as.query(api.searchEverything.results, { query });
/** What an agent gets. */
const agent = (w: World, role: "admin" | "member") =>
  w.t.withIdentity({ subject: `user_${role}`, tokenIdentifier: `test|user_${role}`, org_id: ORG_ID, client_id: "client_x" } as never);
const NOTHING = { total: 0, incomplete: false, threads: [] };
const NO_CALLS = { ...NOTHING, threadCount: 0, otherCount: 0, others: [] };

describe("find in these emails", () => {
  it("finds the oldest of 50 emails by its own words, and not those that only repeat it", async () => {
    const w = await world();
    const first = "Hi,\n\nthe marzipan cake must be the first picture.\n\nNora";
    const later = Array.from({ length: 49 }, (_, i) => mail(`Answer ${i + 1} about the site.\n\nOn Mon, Dec 1, 2025 at 9:00 AM Nora <nora@bakery.test> wrote:\n${first.replace(/^/gm, "> ")}`, { from: BO, at: AT + (i + 1) * HOUR }));
    const docId = await thread(w, "The new site", [...later, mail(first)]);
    const found = await find(asMember(w), { docId }, "marzipan");
    expect(found).toMatchObject({ total: 1, incomplete: false, threads: [{ docId, subject: "The new site", hits: [{ name: "Nora Field", at: AT }] }] });
    const [{ line, start, end }] = found.threads[0].hits;
    expect(line.slice(start, end)).toBe("marzipan");
  });

  it("history nobody else here has said is found on the oldest email", async () => {
    const w = await world();
    const docId = await thread(w, "Late", [mail("Yes, do it.\n\n> Shall we take the marzipan\n> cake off?")]);
    expect((await find(asMember(w), { docId }, "marzipan cake")).total).toBe(1);
  });

  it("counts emails, oldest first, by the whole phrase from the start of a word", async () => {
    const w = await world();
    // Saved newest first.
    const docId = await thread(w, "Forms", mails("The form is broken. The form sends twice.", "The platform is fine.", "Two FORMS then.", "Change\nthe  form’s text.").reverse());
    const hits = async (text: string) => (await find(asMember(w), { docId }, text)).threads.flatMap((t) => t.hits.map((hit) => (hit.at - AT) / HOUR));
    expect(await hits("form")).toEqual([0, 2, 3]);
    expect(await hits("form sends")).toEqual([0]);
    expect(await hits("change the form's")).toEqual([3]);
    expect(await hits("form twice")).toEqual([]);
    expect(await hits("f")).toEqual([]);
  });

  it("finds an address, a number with dots and accents as they are", async () => {
    const w = await world();
    const docId = await thread(w, "Odd", mails("Write to fieldbakery@shop.test, not to me.", "It is 100.000 Ft a month.", "A képeket őszre küldjük."));
    const count = async (text: string) => (await find(asMember(w), { docId }, text)).total;
    expect(await count("fieldbakery@shop.test")).toBe(1);
    expect(await count("100.000 Ft")).toBe(1);
    expect(await count("100,000 Ft")).toBe(0);
    expect(await count("KÉPEKET őszre")).toBe(1);
    expect(await count("kepeket")).toBe(0);
  });

  it("finds a word the index leaves out for its length", async () => {
    const w = await world();
    const code = "a1b2c3d4".repeat(5);
    const docId = await thread(w, "Codes", mails("Nothing here.", `The parcel is ${code}.`));
    expect((await find(asMember(w), { docId }, code)).total).toBe(1);
    // Under a whole project the index is the only way: then it is said that more may be there.
    expect(await searchCalls(asMember(w), await w.callsOf(w.team), code)).toEqual({ ...NO_CALLS, incomplete: true });
  });

  it("looks in all threads of a task that the reader may open", async () => {
    const w = await world();
    const one = await thread(w, "Menu", mails("The oven is on the menu."));
    const locked = await thread(w, "Prices", [mail("The oven costs more.", { at: AT + HOUR })]);
    await thread(w, "Not of this task", mails("The oven again."));
    await link(w, one);
    await link(w, locked);
    await w.t.run((ctx) => setAdminsOnly(ctx, w.auth, locked, true));
    expect((await find(asAdmin(w), { taskId: w.taskId }, "oven")).threads.map((t) => t.docId)).toEqual([one, locked]);
    expect(await find(asMember(w), { taskId: w.taskId }, "oven")).toMatchObject({ total: 1, threads: [{ docId: one }] });
    expect(await find(w.other, { taskId: w.taskId }, "oven")).toEqual(NOTHING);
    // On the task, but not on the project's team: the same.
    await w.t.run((ctx) => ctx.db.patch(w.team, { teamMembers: [] }));
    expect(await find(asMember(w), { taskId: w.taskId }, "oven")).toMatchObject({ total: 1, threads: [{ docId: one }] });
  });
});

describe("Calls and emails", () => {
  it("lists threads and calls, newest first, in steps", async () => {
    const w = await world();
    const old = await thread(w, "Old", mails("One.", "The oven works."));
    const granola = await call(w, "Kickoff", AT + 10 * HOUR, "[00:01] Bo: hello");
    const fresh = await thread(w, "Fresh", [mail("Hello from Bo.", { from: BO, at: AT + 20 * HOUR })]);
    const locked = await thread(w, "Locked", [mail("Secret.", { at: AT + 15 * HOUR })]);
    await w.t.run((ctx) => setAdminsOnly(ctx, w.auth, locked, true));
    const docId = await w.callsOf(w.team);
    const calls = (as: Reader, numItems: number, cursor: string | null = null, id = docId) => as.query(api.docs.mail.queries.calls, { docId: id, paginationOpts: { numItems, cursor } });
    // A step is full although a locked page stands between: nobody can tell that there is one.
    const step = await calls(asMember(w), 2);
    expect(step.page).toEqual([
      { docId: fresh, kind: "thread", title: "Fresh", source: "Email", at: AT + 20 * HOUR, count: 1, writers: [{ name: "Bo Lind", ours: false }], snippet: "Hello from Bo." },
      { docId: granola, kind: "call", title: "Kickoff", source: "Granola", at: AT + 10 * HOUR },
    ]);
    expect((await calls(asMember(w), 2, step.continueCursor)).page).toMatchObject([{ docId: old, count: 2, at: AT + HOUR, snippet: "The oven works." }]);
    expect((await calls(asAdmin(w), 10)).page.map((row) => row.docId)).toEqual([fresh, locked, granola, old]);
    expect(await calls(w.other, 10)).toMatchObject({ page: [], isDone: true });
    // A page that is not "Calls and emails" gives nothing.
    expect(await calls(asAdmin(w), 10, null, old)).toMatchObject({ page: [], isDone: true });
    expect(await searchCalls(asAdmin(w), old, "oven")).toEqual(NO_CALLS);
    // A step does not leave this page for another project's.
    expect((await calls(asMember(w), 10, null, await w.callsOf(w.foreign))).page).toEqual([]);
  });

  it("answers with emails by thread, newest first, then with subjects, people and calls", async () => {
    const w = await world();
    const one = await thread(w, "Menu", mails("The oven one.", "Nothing.", "The oven two."));
    const two = await thread(w, "Footer", [mail("Our oven again.", { at: AT + 30 * HOUR })]);
    const subject = await thread(w, "Oven pictures", [mail("See the list.", { at: AT + 40 * HOUR })]);
    const person = await thread(w, "Hello", [mail("Good day.", { from: "Olga Oven <olga@bakery.test>", at: AT + 50 * HOUR })]);
    const talk = await call(w, "Kickoff", AT + 60 * HOUR, "[00:01] Bo: hello\n[00:09] Nora: we bake at six");
    await thread(w, "Oven of others", mails("The oven."), { kind: "project", projectId: w.foreign });
    const docId = await w.callsOf(w.team);
    const found = await searchCalls(asMember(w), docId, "oven");
    expect(found).toMatchObject({ total: 3, threadCount: 2, otherCount: 3, incomplete: false });
    expect(found.threads.map((t) => [t.docId, t.count, t.hits.map((hit) => hit.line)])).toEqual([
      [two, 1, ["Our oven again."]],
      [one, 2, ["The oven two.", "The oven one."]],
    ]);
    expect(found.others.map((row) => [row.docId, row.kind, row.found?.line ?? null])).toEqual([
      [talk, "call", "We talked about the oven."],
      [person, "thread", "Olga Oven"],
      [subject, "thread", null],
    ]);
    expect((await searchCalls(asMember(w), docId, "bake at six")).others).toMatchObject([{ docId: talk, title: "Kickoff" }]);
    expect(await searchCalls(asMember(w), docId, "o")).toEqual(NO_CALLS);
  });

  it("shows 20 hits of a thread and counts them all", async () => {
    const w = await world();
    await thread(w, "Long", mails(...Array.from({ length: 33 }, (_, i) => `Number ${i}: the oven.`)));
    const { total, threads } = await searchCalls(asMember(w), await w.callsOf(w.team), "oven");
    expect([total, threads[0].count, threads[0].hits.length]).toEqual([33, 33, 20]);
    expect(threads[0].hits.map((hit) => hit.line).slice(0, 2)).toEqual(["Number 32: the oven.", "Number 31: the oven."]);
  });
});

describe("search everything", () => {
  it("answers with the email that says it best, once for its thread", async () => {
    const w = await world();
    const docId = await thread(w, "Pictures", mails("The oven. And later the photos.", "The oven photos arrive in March.", "Only the oven. Thanks, Nora Field"));
    const { pages } = await everything(asMember(w), "oven photos");
    expect(pages).toMatchObject([{ _id: docId, part: "email", passage: "The oven photos arrive in March.", hasAll: true, email: { name: "Nora Field", at: AT + HOUR } }]);
    // Asked for a person, the page answers with the person, not with an email that names them.
    expect((await everything(asMember(w), "Nora Field")).pages).toMatchObject([{ _id: docId, part: "people", email: null }]);
  });

  it("tells an agent which email it is", async () => {
    const w = await world();
    const docId = await thread(w, "Pictures", [mail("The oven photos arrive in March.", { externalId: "18c2" }), mail("The menu is fine.", { at: AT + HOUR })]);
    const search = (query: string, more: object = {}) => agent(w, "member").query(api.mcp.search.docs, { offset: 0, limit: 25, query, ...more });
    expect((await search("photos arrive")).rows).toMatchObject([{ id: docId, passage: "The oven photos arrive in March.", passageIn: "email", email: { from: "Nora Field", at: AT, id: "18c2" } }]);
    expect((await search("menu")).rows).toMatchObject([{ id: docId, email: { at: AT + HOUR, id: "" } }]);
    expect((await search("menu", { project: w.foreign })).rows).toEqual([]);
  });

  it("a long thread full of the word does not hide the other pages", async () => {
    const w = await world();
    await thread(w, "Long", mails(...Array.from({ length: 300 }, (_, i) => `Number ${i}: the oven.`)));
    const others = [];
    for (let i = 0; i < 8; i += 1) others.push(await thread(w, `Short ${i}`, mails("The oven.")));
    const note = await w.t.run((ctx) => createDoc(ctx, w.auth, { place: { kind: "company" }, title: "Oven rules" }));
    for (const as of [asAdmin(w), asMember(w)]) {
      const { pages, incomplete } = await everything(as, "oven");
      expect(pages.map((p) => p._id)).toEqual(expect.arrayContaining([...others, note]));
      expect([pages.length, incomplete]).toEqual([10, false]);
    }
  });

  it("says so when one thread takes all that a search may read", async () => {
    const w = await world();
    const long = await thread(w, "Long", mails("The oven."));
    await repeatWords(w, 1000);
    await thread(w, "Late", mails("The oven."));
    const { pages, incomplete } = await everything(asAdmin(w), "oven");
    expect(pages.map((p) => p._id)).toEqual([long]);
    expect(incomplete).toBe(true);
    expect((await searchCalls(asAdmin(w), await w.callsOf(w.team), "oven")).incomplete).toBe(true);
  });

  it("emails of other projects do not use up a search in one", async () => {
    const w = await world();
    await thread(w, "Elsewhere", mails("The oven."), { kind: "project", projectId: w.foreign });
    await repeatWords(w, 1000);
    const here = await thread(w, "Here", mails("The oven."));
    for (const role of ["admin", "member"] as const) {
      const found = await agent(w, role).query(api.mcp.search.docs, { offset: 0, limit: 25, query: "oven", project: w.team });
      expect([found.rows.map((row) => row.id), found.incomplete]).toEqual([[here], false]);
    }
  });
});

describe("nobody finds an email they cannot open", () => {
  /** Who finds "marzipan": by `find` in the thread, under both "Calls and emails" pages, in the app's search and as an agent. */
  const who = async (w: World, docId: Id<"docs">) => {
    const pages = [await w.callsOf(w.team), await w.callsOf(w.foreign)];
    const ways = async (as: Reader, mcp: Reader) => ({
      find: (await find(as, { docId }, "marzipan")).total,
      calls: (await Promise.all(pages.map((page) => searchCalls(as, page, "marzipan")))).map((r) => r.total + r.others.length),
      app: (await everything(as, "marzipan")).pages.length,
      mcp: (await mcp.query(api.mcp.search.docs, { offset: 0, limit: 25, query: "marzipan" })).rows.length,
    });
    return { admin: await ways(asAdmin(w), agent(w, "admin")), member: await ways(asMember(w), agent(w, "member")) };
  };
  const NO = { find: 0, calls: [0, 0], app: 0, mcp: 0 };
  const IN_TEAM = { find: 1, calls: [1, 0], app: 1, mcp: 1 };
  const jobs = (w: World) => w.t.finishAllScheduledFunctions(vi.runAllTimers);

  it("a thread is found where it is, by who may read it there", async () => {
    const w = await world();
    vi.useFakeTimers({ now: AT + 90 * 24 * HOUR });
    const docId = await thread(w, "Cakes", mails("The marzipan cake."));
    expect(await who(w, docId)).toEqual({ admin: IN_TEAM, member: IN_TEAM });
    expect(await find(w.other, { docId }, "marzipan")).toEqual(NOTHING);
    expect(await searchCalls(w.other, await w.callsOf(w.team), "marzipan")).toEqual(NO_CALLS);
    expect((await everything(w.other, "marzipan")).pages).toEqual([]);

    // Locked: at once, before its words have followed, and after.
    await w.t.run((ctx) => setAdminsOnly(ctx, w.auth, docId, true));
    expect((await who(w, docId)).member).toEqual(NO);
    await jobs(w);
    expect(await who(w, docId)).toEqual({ admin: IN_TEAM, member: NO });
    await w.t.run((ctx) => setAdminsOnly(ctx, w.auth, docId, false));
    await jobs(w);
    expect((await who(w, docId)).member).toEqual(IN_TEAM);

    // Moved to a project the member is not in.
    const foreign = { kind: "project" as const, projectId: w.foreign };
    const parentDocId = await w.callsOf(w.foreign);
    await w.t.run((ctx) => moveDoc(ctx, w.auth, docId, { place: foreign, parentDocId }, true));
    expect((await who(w, docId)).member).toEqual(NO);
    await jobs(w);
    expect(await who(w, docId)).toEqual({ admin: { ...IN_TEAM, calls: [0, 1] }, member: NO });

    // Archived: only somebody who has the page open can still look in it.
    await w.t.run((ctx) => archiveDoc(ctx, w.auth, docId));
    expect((await who(w, docId)).admin).toEqual({ ...NO, find: 1 });
    await jobs(w);
    expect(await who(w, docId)).toEqual({ admin: { ...NO, find: 1 }, member: NO });
    await w.t.run((ctx) => restoreDoc(ctx, w.auth, docId));
    await jobs(w);
    expect((await who(w, docId)).admin).toEqual({ ...IN_TEAM, calls: [0, 1] });
  });

  it("who works on its task finds it in every search, and no other thread of that project", async () => {
    const w = await world();
    const place = { kind: "project" as const, projectId: w.foreign };
    // A workspace full of the same word, in threads that are not theirs, does not hide it.
    await w.t.run((ctx) => ctx.db.patch(w.team, { teamMembers: [] }));
    await thread(w, "Many", mails("The marzipan."));
    await repeatWords(w, 1100);
    const docId = await thread(w, "Cakes", mails("The marzipan cake."), place);
    await thread(w, "Pies", mails("The marzipan pie."), place);
    expect((await who(w, docId)).member).toEqual(NO);
    await link(w, docId);
    expect((await who(w, docId)).member).toMatchObject({ find: 1, app: 1, mcp: 1 });
    for (const project of [undefined, w.foreign]) {
      const { rows, incomplete } = await agent(w, "member").query(api.mcp.search.docs, { offset: 0, limit: 25, query: "marzipan", project });
      expect([rows.map((row) => row.id), incomplete]).toEqual([[docId], false]);
    }
  });

  it("a private thread is found by its owner only, not by an admin", async () => {
    const w = await world();
    const docId = await thread(w, "Cakes", mails("The marzipan cake."), { kind: "private", userId: w.userId });
    const owner = { find: 1, calls: [0, 0], app: 1, mcp: 1 };
    expect(await who(w, docId)).toEqual({ admin: owner, member: NO });
    await w.t.run(async (ctx) => {
      const scope = `private:${w.memberId}`;
      await ctx.db.patch(docId, { scope, rootKey: scope });
      for (const table of ["docTexts", "docMessageWords"] as const) {
        for (const row of await ctx.db.query(table).collect()) await ctx.db.patch(row._id as Id<typeof table>, { scope, audience: scope } as Partial<Doc<typeof table>>);
      }
    });
    expect(await who(w, docId)).toEqual({ admin: NO, member: owner });
  });
});
