/// <reference types="vite/client" />
// @vitest-environment node
//
// Docs slice 1.1 (docs/prd-docs.md §9, §10): who may read and write a page,
// moving, archiving, and that no typed word is lost when people and an agent
// write at once.
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { collab, getVersion, receiveTransaction, sendableSteps } from "prosemirror-collab";
import { EditorState } from "@tiptap/pm/state";
import { Step } from "@tiptap/pm/transform";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import schema from "../schema";
import { docSchema } from "../../lib/docs/schema";
import type { PlaceInput } from "../docs/pages";
import { trashDoc, bodyOf, createDoc, editDoc, ensureCallsPage, moveDoc, renameDoc, writeSynced } from "../docs/write";
import { parseContent } from "../docs/text";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");

const OTHER_ORG = { subject: "user_other", tokenIdentifier: "test|user_other", org_id: "org_other", org_role: "org:admin" } as never;
const company: PlaceInput = { kind: "company" };
const mine: PlaceInput = { kind: "private" };

type World = BillingWorld & {
  team: Id<"projects">;
  foreign: Id<"projects">;
  otherClient: Id<"clients">;
  asOther: ReturnType<BillingWorld["t"]["withIdentity"]>;
};

/** The member is on `team` (client Acme), not on `foreign` (another client). */
async function world(): Promise<World> {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId: team } = await addProject(w, { teamMembers: [w.memberId] });
  const { projectId: foreign } = await addProject(w, {});
  const otherClient = await w.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("users", { name: "Other", externalId: "user_other", createdAt: now, updatedAt: now });
    const id = await ctx.db.insert("clients", { orgId: ORG_ID, name: "Beta", currency: "EUR", createdAt: now, updatedAt: now, createdBy: w.userId });
    await ctx.db.patch(foreign, { clientId: id });
    return id;
  });
  return { ...w, team, foreign, otherClient, asOther: w.t.withIdentity(OTHER_ORG) };
}

const auth = (w: World, via = false) =>
  ({
    userId: w.userId,
    orgId: ORG_ID,
    orgRole: "admin",
    isAdmin: true,
    user: null as never,
    ...(via ? { via: { kind: "mcp" as const, clientId: "c", clientName: "Grok Bot" } } : {}),
  }) as const;

const text = async (w: World, docId: Id<"docs">) =>
  w.t.run(async (ctx) => {
    const body = await bodyOf(ctx, docId);
    const doc = parseContent(body!.content);
    return { text: doc.textBetween(0, doc.content.size, "\n"), version: body!.version };
  });

const agentEdit = (w: World, docId: Id<"docs">, oldText: string, newText: string, expectedVersion: number) =>
  w.t.run((ctx) => editDoc(ctx, auth(w, true), docId, { expectedVersion, edits: [{ oldText, newText, reason: "Said on the call", source: "Call" }] }));

// The helper's `t` knows no schema, so the search index needs the app's own context type.
const searchTexts = (ctx: QueryCtx, words: string) =>
  ctx.db
    .query("docTexts")
    .withSearchIndex("search_text", (q) => q.search("text", words).eq("orgId", ORG_ID).eq("audience", "shared"))
    .take(10);

const withText = (w: World, ...lines: string[]) =>
  w.t.run((ctx) =>
    createDoc(ctx, auth(w), {
      place: { kind: "company" },
      title: "Page",
      content: docSchema().nodeFromJSON({
        type: "doc",
        content: lines.map((t) => ({ type: "paragraph", ...(t ? { content: [{ type: "text", text: t }] } : {}) })),
      }),
    }),
  );

// ─── Access ──────────────────────────────────────────────────────────────────

describe("who sees a page (§9)", () => {
  async function pages(w: World) {
    const admin = asAdmin(w);
    const make = (place: PlaceInput) => admin.mutation(api.docs.pages.create, { place, title: "secret title" });
    const locked = await make({ kind: "project", projectId: w.team });
    const underLock = await admin.mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.team }, parentDocId: locked, title: "secret title" });
    await admin.mutation(api.docs.pages.setAdminsOnly, { docId: locked, adminsOnly: true });
    return {
      company: await make(company),
      adminPrivate: await make(mine),
      memberPrivate: await asMember(w).mutation(api.docs.pages.create, { place: mine, title: "member's own" }),
      teamProject: await make({ kind: "project", projectId: w.team }),
      foreignProject: await make({ kind: "project", projectId: w.foreign }),
      teamClient: await make({ kind: "client", clientId: w.clientId }),
      foreignClient: await make({ kind: "client", clientId: w.otherClient }),
      locked,
      underLock,
    };
  }

  it("each page opens only for the people the plan names, on every read and write", async () => {
    const w = await world();
    const p = await pages(w);
    const sees = {
      admin: ["company", "adminPrivate", "teamProject", "foreignProject", "teamClient", "foreignClient", "locked", "underLock"],
      member: ["company", "memberPrivate", "teamProject", "teamClient"],
      other: [] as string[],
    };
    for (const [who, as] of [["admin", asAdmin(w)], ["member", asMember(w)], ["other", w.asOther]] as const) {
      for (const [name, docId] of Object.entries(p)) {
        const allowed = sees[who].includes(name);
        const label = `${who} ${name}`;
        expect((await as.query(api.docs.pages.get, { docId })) !== null, label).toBe(allowed);
        const attempts: [string, () => Promise<unknown>][] = [
          ["snapshot", () => as.query(api.docs.sync.getSnapshot, { id: docId })],
          ["latest", () => as.query(api.docs.sync.latestVersion, { id: docId })],
          ["steps", () => as.query(api.docs.sync.getSteps, { id: docId, version: 1 })],
          ["synced", () => as.query(api.docs.sync.synced, { docId })],
          ["transcript", () => as.query(api.docs.sync.transcript, { docId })],
          ["markdown", () => as.query(api.docs.pages.markdown, { docId })],
          ["versions", () => as.query(api.docs.history.versions, { docId })],
          ["changes", () => as.query(api.docs.history.changes, { docId })],
          ["rename", () => as.mutation(api.docs.pages.rename, { docId, title: "x" })],
          ["submit", () => as.mutation(api.docs.sync.submitSteps, { id: docId, version: 1, clientId: "c", steps: [] })],
          ["favorite", () => as.mutation(api.docs.pages.setFavorite, { docId, favorite: true })],
          ["duplicate", () => as.mutation(api.docs.pages.duplicate, { docId })],
        ];
        for (const [action, run] of attempts) {
          if (allowed) await expect(run(), `${label} ${action}`).resolves.not.toThrow();
          else await expect(run(), `${label} ${action}`).rejects.toThrow("Page not found");
        }
      }
    }
  });

  it("the meeting layout files the page among the calls and answers with the project's open tasks", async () => {
    const w = await world();
    const member = asMember(w);
    const docId = await member.mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.team } });
    const taskId = await member.mutation(api.docs.tasks.create, { docId, known: [], lines: [{ title: "Send the plan", assigneeIds: [] }] });
    expect(await member.mutation(api.docs.pages.asMeeting, { docId })).toEqual(taskId);
    const page = await member.query(api.docs.pages.get, { docId });
    expect([page!.title, page!.above.map((a) => a.isCalls)]).toEqual(["Meeting", [true]]);
    // A page put inside another one stays there.
    const inside = await member.mutation(api.docs.pages.create, { place: { kind: "company" }, parentDocId: await member.mutation(api.docs.pages.create, { place: company, title: "Team meetings" }), title: "Monday" });
    expect(await member.mutation(api.docs.pages.asMeeting, { docId: inside })).toEqual([]);
    expect((await member.query(api.docs.pages.get, { docId: inside }))!.above.map((a) => a.title)).toEqual(["Team meetings"]);
    const foreign = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.foreign } });
    await expect(member.mutation(api.docs.pages.asMeeting, { docId: foreign })).rejects.toThrow("Page not found");
    await expect(w.asOther.mutation(api.docs.pages.asMeeting, { docId })).rejects.toThrow("Page not found");
  });

  it("the page for agents is started by an admin, once per workspace, and agents cannot write it", async () => {
    const w = await world();
    await expect(asMember(w).mutation(api.docs.pages.startForAgents, {})).rejects.toThrow("Only admins");
    expect(await asMember(w).query(api.docs.pages.forAgents, {})).toBeNull();
    const docId = await asAdmin(w).mutation(api.docs.pages.startForAgents, {});
    expect(await asAdmin(w).mutation(api.docs.pages.startForAgents, {})).toBe(docId);
    expect(await asMember(w).query(api.docs.pages.forAgents, {})).toBe(docId);
    expect(await w.asOther.query(api.docs.pages.forAgents, {})).toBeNull();
    await expect(w.t.run((ctx) => renameDoc(ctx, auth(w, true), docId, "Mine"))).rejects.toThrow("Only people edit them");
  });

  it("lists show nothing the caller may not open", async () => {
    const w = await world();
    const p = await pages(w);
    const member = asMember(w);
    const places = await member.query(api.docs.pages.places, {});
    expect(places.map((c) => [c.name, c.projects.map((x) => x._id)])).toEqual([["Acme", [w.team]]]);
    expect(await member.query(api.docs.pages.children, { place: { kind: "project", projectId: w.foreign } })).toMatchObject({ rows: [] });
    expect(await member.query(api.docs.pages.children, { place: { kind: "project", projectId: w.team }, parentDocId: p.locked })).toMatchObject({ rows: [] });
    const { rows: team } = await member.query(api.docs.pages.children, { place: { kind: "project", projectId: w.team } });
    expect(team.map((d) => d._id)).toEqual([p.teamProject]);
    const recent = await member.query(api.docs.pages.recent, {});
    expect(recent.map((d) => d._id).sort()).toEqual([p.company, p.memberPrivate, p.teamProject, p.teamClient].sort());
    expect(await w.asOther.query(api.docs.pages.recent, {})).toEqual([]);
    expect(await w.asOther.query(api.docs.pages.places, {})).toEqual([]);
  });

  it("a client's page lists only the project pages the reader may open", async () => {
    const w = await world();
    const p = await pages(w);
    const { projectId: hidden } = await addProject(w, {});
    const notMine = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "project", projectId: hidden }, title: "x" });
    const ids = async (as: ReturnType<typeof asAdmin>, clientId = w.clientId) => (await as.query(api.docs.pages.recentOfClient, { clientId })).map((d) => d._id).sort();
    expect(await ids(asMember(w))).toEqual([p.teamProject]);
    expect(await ids(asAdmin(w))).toEqual([p.teamProject, p.locked, p.underLock, notMine].sort());
    expect(await ids(asMember(w), w.otherClient)).toEqual([]);
    expect(await ids(w.asOther)).toEqual([]);
  });

  it("nobody writes into a place they cannot read", async () => {
    const w = await world();
    const p = await pages(w);
    const member = asMember(w);
    for (const place of [{ kind: "project", projectId: w.foreign }, { kind: "client", clientId: w.otherClient }] as PlaceInput[]) {
      await expect(member.mutation(api.docs.pages.create, { place })).rejects.toThrow("cannot add pages there");
      await expect(member.mutation(api.docs.pages.move, { docId: p.memberPrivate, place, confirmWider: true })).rejects.toThrow("cannot add pages there");
      await expect(member.mutation(api.docs.pages.ensureBrief, { place })).rejects.toThrow("Page not found");
      expect(await member.query(api.docs.pages.brief, { place })).toBeNull();
    }
    await expect(member.mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.team }, parentDocId: p.locked })).rejects.toThrow("Page not found");
    await expect(w.asOther.mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.team } })).rejects.toThrow("cannot add pages there");
    await expect(member.mutation(api.docs.pages.setAdminsOnly, { docId: p.teamProject, adminsOnly: true })).rejects.toThrow("Only admins");
    await expect(w.t.query(api.docs.pages.recent, {})).rejects.toThrow("Not authenticated");
  });

  it("leaving a project's team closes its pages at once", async () => {
    const w = await world();
    const docId = await asMember(w).mutation(api.docs.pages.create, { place: { kind: "project", projectId: w.team } });
    await w.t.run((ctx) => ctx.db.patch(w.team, { teamMembers: [] }));
    expect(await asMember(w).query(api.docs.pages.get, { docId })).toBeNull();
  });

  it("search rows carry an audience that follows moves, locks and archiving", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const docId = await admin.mutation(api.docs.pages.create, { place: mine, title: "A" });
    const child = await admin.mutation(api.docs.pages.create, { place: mine, parentDocId: docId, title: "B" });
    const audience = () => w.t.run(async (ctx) => (await ctx.db.query("docTexts").collect()).map((r) => r.audience));
    expect(await audience()).toEqual([`private:${w.userId}`, `private:${w.userId}`]);
    await admin.mutation(api.docs.pages.move, { docId, place: company, confirmWider: true });
    expect(await audience()).toEqual(["shared", "shared"]);
    await admin.mutation(api.docs.pages.setAdminsOnly, { docId, adminsOnly: true });
    expect(await audience()).toEqual(["admins", "admins"]);
    expect(await asMember(w).query(api.docs.pages.get, { docId: child })).toBeNull();
    await admin.mutation(api.docs.pages.trash, { docId });
    expect(await audience()).toEqual([]);
    await admin.mutation(api.docs.pages.restore, { docId });
    expect(await audience()).toEqual(["admins", "admins"]);
  });
});

// ─── Places ──────────────────────────────────────────────────────────────────

describe("the tree (§3)", () => {
  const titles = async (w: World, place: PlaceInput, parentDocId?: Id<"docs">) =>
    (await asAdmin(w).query(api.docs.pages.children, { place, parentDocId })).rows.map((d) => d.title);

  it("keeps the order pages are given, and Undo puts a page back", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const make = (title: string, extra = {}) => admin.mutation(api.docs.pages.create, { place: company, title, ...extra });
    const a = await make("a");
    const b = await make("b");
    const c = await make("c");
    await make("d", { afterId: a });
    expect(await titles(w, company)).toEqual(["a", "d", "b", "c"]);
    const moved = await admin.mutation(api.docs.pages.move, { docId: a, place: company, afterId: b });
    expect(await titles(w, company)).toEqual(["d", "b", "a", "c"]);
    if (moved.status !== "moved") throw new Error("not moved");
    await admin.mutation(api.docs.pages.move, { docId: a, ...moved.from });
    expect(await titles(w, company)).toEqual(["a", "d", "b", "c"]);
    await admin.mutation(api.docs.pages.move, { docId: c, place: company, beforeId: a });
    expect(await titles(w, company)).toEqual(["c", "a", "d", "b"]);
  });

  it("asks before more people can read a page, and takes the pages inside along", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const docId = await admin.mutation(api.docs.pages.create, { place: mine, title: "p" });
    const child = await admin.mutation(api.docs.pages.create, { place: mine, parentDocId: docId, title: "c" });
    const project: PlaceInput = { kind: "project", projectId: w.team };
    expect(await admin.mutation(api.docs.pages.move, { docId, place: project })).toEqual({ status: "confirm", newReaders: 1, pagesInside: 1 });
    expect(await asMember(w).query(api.docs.pages.get, { docId: child })).toBeNull();
    expect(await admin.mutation(api.docs.pages.move, { docId, place: project, confirmWider: true })).toMatchObject({ status: "moved" });
    expect((await asMember(w).query(api.docs.pages.get, { docId: child }))?.project?._id).toBe(w.team);
    // Fewer readers: no question.
    expect(await admin.mutation(api.docs.pages.move, { docId, place: { kind: "project", projectId: w.foreign } })).toMatchObject({ status: "moved" });
    expect(await asMember(w).query(api.docs.pages.get, { docId: child })).toBeNull();
  });

  it("refuses loops, moving a brief, and taking a colleague's page into Private", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const project: PlaceInput = { kind: "project", projectId: w.team };
    const a = await admin.mutation(api.docs.pages.create, { place: project, title: "a" });
    const b = await admin.mutation(api.docs.pages.create, { place: project, parentDocId: a, title: "b" });
    await expect(admin.mutation(api.docs.pages.move, { docId: a, place: project, parentDocId: b })).rejects.toThrow("inside itself");
    await expect(admin.mutation(api.docs.pages.move, { docId: a, place: project, parentDocId: a })).rejects.toThrow("inside itself");
    await expect(admin.mutation(api.docs.pages.move, { docId: a, place: company, parentDocId: b })).rejects.toThrow("somewhere else");
    const brief = await admin.mutation(api.docs.pages.ensureBrief, { place: project });
    expect(await admin.mutation(api.docs.pages.ensureBrief, { place: project })).toBe(brief);
    await expect(admin.mutation(api.docs.pages.move, { docId: brief, place: company })).rejects.toThrow("stays where it is");
    await expect(admin.mutation(api.docs.pages.trash, { docId: brief })).rejects.toThrow("cannot be deleted");
    await expect(asMember(w).mutation(api.docs.pages.move, { docId: a, place: mine })).rejects.toThrow("Only pages you made");
  });

  it("deletes and restores a page with what is inside, but not what was deleted before", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const a = await admin.mutation(api.docs.pages.create, { place: company, title: "a" });
    const b = await admin.mutation(api.docs.pages.create, { place: company, parentDocId: a, title: "b" });
    const c = await admin.mutation(api.docs.pages.create, { place: company, parentDocId: a, title: "c" });
    await admin.mutation(api.docs.pages.trash, { docId: c });
    await admin.mutation(api.docs.pages.trash, { docId: a });
    expect(await titles(w, company)).toEqual([]);
    await expect(admin.mutation(api.docs.pages.rename, { docId: b, title: "x" })).rejects.toThrow("in Trash");
    await admin.mutation(api.docs.pages.restore, { docId: a });
    expect(await titles(w, company, a)).toEqual(["b"]);
    // Its parent is in Trash: it comes back at the top.
    await admin.mutation(api.docs.pages.trash, { docId: a });
    await admin.mutation(api.docs.pages.restore, { docId: c });
    expect(await titles(w, company)).toEqual(["c"]);
  });

  it("notes of a meeting stay out of a Calls page only admins read", async () => {
    const w = await world();
    const place = { kind: "project", projectId: w.team } as const;
    const locked = await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place));
    await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: locked, adminsOnly: true });
    const next = await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place));
    expect(next).not.toBe(locked);
    expect(await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place))).toBe(next);
  });

  it("one Calls page per project; a project or client with pages is not deleted", async () => {
    const w = await world();
    const place = { kind: "project", projectId: w.team } as const;
    const first = await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place));
    expect(await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place))).toBe(first);
    await w.t.run(async (ctx) => {
      for (const task of await ctx.db.query("tasks").collect()) await ctx.db.delete(task._id);
    });
    await asAdmin(w).mutation(api.docs.pages.create, { place, parentDocId: first });
    await expect(asAdmin(w).mutation(api.projects.remove, { id: w.team })).rejects.toThrow("with pages — delete those first");
    await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "client", clientId: w.otherClient } });
    await expect(asAdmin(w).mutation(api.clients.remove, { id: w.otherClient })).rejects.toThrow("pages in Docs");
  });

  it("a copy keeps the words and the call summary, not the task or the comments", async () => {
    const w = await world();
    const taskId = await w.t.run(async (ctx) => (await ctx.db.query("tasks").first())!._id);
    const docId = await w.t.run(async (ctx) => {
      const content = docSchema().nodeFromJSON({
        type: "doc",
        content: [
          { type: "taskList", content: [{ type: "taskItem", attrs: { taskId, checked: false }, content: [{ type: "paragraph" }] }] },
          { type: "paragraph", content: [{ type: "text", text: "words", marks: [{ type: "comment", attrs: { threadId: "t" } }] }, { type: "taskTag", attrs: { taskId } }] },
        ],
      });
      const id = await createDoc(ctx, auth(w), { place: { kind: "company" }, title: "Call", content });
      await writeSynced(ctx, auth(w), (await ctx.db.get(id))!, content);
      return id;
    });
    const copy = await asAdmin(w).mutation(api.docs.pages.duplicate, { docId });
    const { content } = (await asAdmin(w).query(api.docs.sync.getSnapshot, { id: copy })) as { content: string };
    expect(content).toContain("Support");
    expect(content).toContain("words");
    expect(content).not.toContain(taskId);
    expect(content).not.toContain('"comment"');
    expect(await asAdmin(w).query(api.docs.sync.synced, { docId: copy })).not.toBeNull();
  });
});

// ─── Writing together ────────────────────────────────────────────────────────

/** An open editor: what prosemirror-collab and the package's browser part do. */
class Editor {
  state!: EditorState;
  constructor(
    readonly as: ReturnType<BillingWorld["t"]["withIdentity"]>,
    readonly docId: Id<"docs">,
    readonly name: string,
  ) {}

  async open() {
    const snapshot = await this.as.query(api.docs.sync.getSnapshot, { id: this.docId });
    if (snapshot.content === null) throw new Error("no text");
    this.state = EditorState.create({ doc: parseContent(snapshot.content), plugins: [collab({ version: snapshot.version, clientID: this.name })] });
    return this;
  }
  async pull() {
    const r = await this.as.query(api.docs.sync.getSteps, { id: this.docId, version: getVersion(this.state) });
    if (r.steps.length > 0) this.receive(r.steps, r.clientIds);
  }
  receive(steps: string[], clientIds: string[]) {
    this.state = this.state.apply(receiveTransaction(this.state, steps.map((s) => Step.fromJSON(docSchema(), JSON.parse(s))), clientIds));
  }
  type(after: string, words: string) {
    let at = -1;
    this.state.doc.descendants((n, pos) => {
      const i = n.isTextblock && at < 0 ? n.textContent.indexOf(after) : -1;
      if (i >= 0) at = pos + 1 + i + after.length;
    });
    if (at < 0) return false;
    this.state = this.state.apply(this.state.tr.insertText(words, at));
    return true;
  }
  sending() {
    const s = sendableSteps(this.state)!;
    return { id: this.docId, version: s.version, clientId: this.name, steps: s.steps.map((x) => JSON.stringify(x.toJSON())) };
  }
  async push() {
    for (let i = 0; i < 20 && sendableSteps(this.state); i += 1) {
      const sent = this.sending();
      const r = await this.as.mutation(api.docs.sync.submitSteps, sent);
      if (r.status === "synced") this.receive(sent.steps, sent.steps.map(() => this.name));
      else this.receive(r.steps, r.clientIds);
    }
    if (sendableSteps(this.state)) throw new Error("never synced");
  }
  text() {
    return this.state.doc.textBetween(0, this.state.doc.content.size, "\n");
  }
}

describe("writing together (§10)", () => {
  it("two people and an agent: everyone ends with the same text and no typed word is lost", async () => {
    let words = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      let s = seed;
      const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const w = await world();
      const docId = await withText(w, "Anna:", "Bela:", "Launch on March 12", "Both:");
      const a = await new Editor(asAdmin(w), docId, "a").open();
      const b = await new Editor(asMember(w), docId, "b").open();
      const typed: string[] = [];
      let launch = 12;
      for (let i = 0; i < 40; i += 1) {
        const x = rnd();
        const word = `<${i}>`;
        if (x < 0.3) typed.push(...(a.type(rnd() < 0.5 ? "Anna:" : "Both:", word) ? [word] : []));
        else if (x < 0.6) typed.push(...(b.type(rnd() < 0.5 ? "Bela:" : "Both:", word) ? [word] : []));
        else if (x < 0.7) await a.push();
        else if (x < 0.8) await b.push();
        else if (x < 0.85) await a.pull();
        else if (x < 0.9) await b.pull();
        else await agentEdit(w, docId, `March ${launch}`, `March ${(launch += 1)}`, (await text(w, docId)).version);
      }
      await a.push();
      await b.push();
      await a.pull();
      await b.pull();
      const server = (await text(w, docId)).text;
      expect(a.text()).toBe(server);
      expect(b.text()).toBe(server);
      expect(server).toContain(`March ${launch}`);
      for (const word of typed) expect(server.split(word).length, `${seed} ${word}`).toBe(2);
      words += typed.length;
    }
    expect(words).toBeGreaterThan(500);
  }, 60_000);

  it("typing inside the sentence an agent changes survives", async () => {
    const w = await world();
    const docId = await withText(w, "Launch on March 12 with the new site");
    const a = await new Editor(asMember(w), docId, "a").open();
    a.type("Launch", " hopefully");
    a.type("March 12", " at noon");
    await agentEdit(w, docId, "Launch on March 12 with the new site", "Launch on March 26 with the new site", 1);
    await a.push();
    expect((await text(w, docId)).text).toBe("Launch hopefully on March 26 at noon with the new site");
  });

  it("a stale or unclear agent edit changes nothing", async () => {
    const w = await world();
    const docId = await withText(w, "yes yes", "one");
    await expect(agentEdit(w, docId, "yes", "no", 1)).rejects.toThrow("more than once");
    const a = await new Editor(asMember(w), docId, "a").open();
    a.type("one", "!");
    await a.push();
    await expect(agentEdit(w, docId, "one!", "two", 1)).rejects.toThrow("Someone changed this page");
    expect((await text(w, docId)).text).toBe("yes yes\none!");
    expect(await w.t.run((ctx) => ctx.db.query("docChanges").collect())).toEqual([]);
  });

  it("the same steps sent twice are saved once", async () => {
    const w = await world();
    const docId = await withText(w, "hello");
    const a = await new Editor(asMember(w), docId, "a").open();
    a.type("hello", "!");
    await asMember(w).mutation(api.docs.sync.submitSteps, a.sending());
    await a.push();
    expect((await text(w, docId)).text).toBe("hello!");
    expect(a.text()).toBe("hello!");
  });

  it("steps that do not fit, forged attributes and whole-text replacements are refused", async () => {
    const w = await world();
    const docId = await withText(w, "hello");
    const send = (step: unknown) => asMember(w).mutation(api.docs.sync.submitSteps, { id: docId, version: 1, clientId: "x", steps: [JSON.stringify(step)] });
    const paragraph = (inline: unknown) => ({ stepType: "replace", from: 7, to: 7, slice: { content: [{ type: "paragraph", content: [inline] }] } });
    await expect(send({ stepType: "replace", from: 900, to: 901 })).rejects.toThrow("does not fit");
    await expect(send({ stepType: "nope" })).rejects.toThrow("does not fit");
    await expect(send(paragraph({ type: "script" }))).rejects.toThrow("does not fit");
    await expect(send(paragraph({ type: "taskTag", attrs: { taskId: { a: 1 } } }))).rejects.toThrow("does not fit");
    await expect(send(paragraph({ type: "text", text: "x".repeat(650_000) }))).rejects.toThrow("page is full");
    await asMember(w).mutation(api.docs.sync.submitSnapshot, { id: docId, version: 9, content: '{"type":"doc"}' });
    expect(await text(w, docId)).toEqual({ text: "hello", version: 1 });
  });

  it("a long offline spell catches up; past the kept steps the editor is told to reload", async () => {
    const w = await world();
    const docId = await withText(w, "A:", "B:");
    const a = await new Editor(asAdmin(w), docId, "a").open();
    const late = await new Editor(asAdmin(w), docId, "late").open();
    const b = await new Editor(asMember(w), docId, "b").open();
    a.type("A:", "offline work");
    for (let i = 0; i < 600; i += 1) b.type("B:", "x");
    await b.push();
    await a.push();
    expect((await text(w, docId)).text).toContain("offline work");
    await w.t.run(async (ctx) => {
      for (const step of await ctx.db.query("docSteps").take(10)) await ctx.db.delete(step._id);
    });
    await expect(late.pull()).rejects.toThrow("Reload");
  });
});

// ─── Agent changes and history ───────────────────────────────────────────────

describe("agent changes and history (§2)", () => {
  it("keeps old text, reason and source; Undo restores it and leaves later typing", async () => {
    const w = await world();
    const docId = await withText(w, "Launch on March 12");
    await agentEdit(w, docId, "March 12", "March 26", 1);
    const [change] = await asMember(w).query(api.docs.history.changes, { docId });
    expect(change).toMatchObject({ oldText: "March 12", newText: "March 26", reason: "Said on the call", by: "Grok Bot" });
    const a = await new Editor(asMember(w), docId, "a").open();
    a.type("March 26", ", at noon");
    await a.push();
    await expect(w.asOther.mutation(api.docs.history.undo, { changeId: change._id })).rejects.toThrow("Page not found");
    await asMember(w).mutation(api.docs.history.undo, { changeId: change._id });
    await asMember(w).mutation(api.docs.history.undo, { changeId: change._id });
    expect((await text(w, docId)).text).toBe("Launch on March 12, at noon");
    expect(await asMember(w).query(api.docs.history.changes, { docId })).toEqual([]);
  });

  it("the text before an agent change can be brought back, and so can what it replaced", async () => {
    const w = await world();
    const docId = await withText(w, "one", "two");
    await agentEdit(w, docId, "one\n\ntwo", "three", 1);
    const [before] = await asMember(w).query(api.docs.history.versions, { docId });
    expect(before.reason).toBe("agent");
    await expect(w.asOther.mutation(api.docs.history.restore, { versionId: before._id })).rejects.toThrow("Page not found");
    expect(await w.asOther.query(api.docs.history.version, { versionId: before._id })).toBeNull();
    await asMember(w).mutation(api.docs.history.restore, { versionId: before._id });
    expect((await text(w, docId)).text).toBe("one\ntwo");
    expect(await asMember(w).query(api.docs.history.versions, { docId })).toHaveLength(2);
  });

  it("a brief needs a reason and a source from an agent; For agents pages are for people", async () => {
    const w = await world();
    const place = { kind: "project", projectId: w.team } as const;
    const brief = await asAdmin(w).mutation(api.docs.pages.ensureBrief, { place });
    const edit = (docId: Id<"docs">, input: Parameters<typeof editDoc>[3]) => w.t.run((ctx) => editDoc(ctx, auth(w, true), docId, input));
    await edit(brief, { expectedVersion: 1, markdown: "Launch in March" });
    await expect(edit(brief, { expectedVersion: 2, edits: [{ oldText: "March", newText: "April" }] })).rejects.toThrow("reason and a source");
    await expect(edit(brief, { expectedVersion: 2, markdown: "x" })).rejects.toThrow("with edits");
    const top = await withText(w, "rules");
    const under = await asAdmin(w).mutation(api.docs.pages.create, { place: company, parentDocId: top });
    await w.t.run((ctx) => ctx.db.patch(top, { systemKey: "for_agents" }));
    await expect(edit(under, { expectedVersion: 1, append: "x" })).rejects.toThrow("Only people edit them");
  });

  it("the refresh finds page links and the last writer; old steps are dropped", async () => {
    const w = await world();
    const target = await withText(w, "target");
    const docId = await withText(w, "see");
    await w.t.run((ctx) => editDoc(ctx, auth(w, true), docId, { expectedVersion: 1, append: `[x](doc:${target}) needle` }));
    await w.t.mutation(internal.docs.maintenance.refresh, { docId });
    const page = await asMember(w).query(api.docs.pages.get, { docId: target });
    expect(page?.linkedFrom).toEqual([{ _id: docId, title: "Page" }]);
    expect((await asMember(w).query(api.docs.pages.get, { docId }))?.updatedBy.via).toBe("Grok Bot");
    const rows = await w.t.run((ctx) => searchTexts(ctx as never as QueryCtx, "needle"));
    expect(rows.map((r) => r.docId)).toEqual([docId]);
    await w.t.mutation(internal.docs.maintenance.dropOldSteps, {});
    expect(await w.t.run((ctx) => ctx.db.query("docSteps").collect())).not.toHaveLength(0);
  });
});

// ─── What the review of slice 1.1 found ──────────────────────────────────────

describe("locks, private pages and history", () => {
  const make = (w: World, place: PlaceInput, title: string, parentDocId?: Id<"docs">) =>
    asAdmin(w).mutation(api.docs.pages.create, { place, title, parentDocId });
  const memberSees = async (w: World, docId: Id<"docs">) => (await asMember(w).query(api.docs.pages.get, { docId })) !== null;

  it("a page deleted before its parent was locked stays locked, in Trash and restored", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const a = await make(w, company, "a");
    const c = await make(w, company, "c", a);
    await admin.mutation(api.docs.pages.trash, { docId: c });
    await admin.mutation(api.docs.pages.setAdminsOnly, { docId: a, adminsOnly: true });
    expect(await memberSees(w, c)).toBe(false);
    await admin.mutation(api.docs.pages.restore, { docId: c });
    expect(await memberSees(w, c)).toBe(false);
  });

  it("a lock inside survives a trip to Private and back", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const a = await make(w, company, "a");
    const secret = await make(w, company, "secret", a);
    await admin.mutation(api.docs.pages.setAdminsOnly, { docId: secret, adminsOnly: true });
    const moved = await admin.mutation(api.docs.pages.move, { docId: a, place: mine });
    if (moved.status !== "moved") throw new Error("not moved");
    await admin.mutation(api.docs.pages.move, { docId: a, ...moved.from, confirmWider: true });
    expect(await memberSees(w, a)).toBe(true);
    expect(await memberSees(w, secret)).toBe(false);
  });

  it("restoring a page in the middle brings the pages inside it, and none is left without a place", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const a = await make(w, company, "a");
    const b = await make(w, company, "b", a);
    const c = await make(w, company, "c", b);
    const d = await make(w, company, "d", a);
    await admin.mutation(api.docs.pages.trash, { docId: a });
    await admin.mutation(api.docs.pages.restore, { docId: b });
    expect((await admin.query(api.docs.pages.get, { docId: c }))?.archived).toBe(false);
    const project: PlaceInput = { kind: "project", projectId: w.team };
    await admin.mutation(api.docs.pages.move, { docId: b, place: project, confirmWider: true });
    await admin.mutation(api.docs.pages.restore, { docId: a });
    expect((await admin.query(api.docs.pages.children, { place: company, parentDocId: a })).rows.map((r) => r._id)).toEqual([d]);
    expect((await admin.query(api.docs.pages.children, { place: project, parentDocId: b })).rows.map((r) => r._id)).toEqual([c]);
  });

  it("what was deleted before a page left its project for more readers is only for admins", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const member = asMember(w);
    const docId = await withText(w, "salary list", "plan");
    const inside = await withText(w, "salary list", "plan");
    const foreign: PlaceInput = { kind: "project", projectId: w.foreign };
    await admin.mutation(api.docs.pages.move, { docId, place: foreign });
    await admin.mutation(api.docs.pages.move, { docId: inside, place: foreign, parentDocId: docId });
    for (const id of [docId, inside]) await agentEdit(w, id, "salary list", "hello", 1);
    await new Promise((done) => setTimeout(done, 2));
    await admin.mutation(api.docs.pages.move, { docId, place: company, confirmWider: true });
    for (const id of [docId, inside]) {
      expect(JSON.stringify(await member.query(api.docs.sync.getSnapshot, { id }))).toContain("hello");
      await expect(member.query(api.docs.sync.getSteps, { id, version: 1 })).rejects.toThrow("Reload");
      expect(await member.query(api.docs.history.versions, { docId: id })).toEqual([]);
      expect(await member.query(api.docs.history.changes, { docId: id })).toEqual([]);
      expect(await admin.query(api.docs.history.versions, { docId: id })).not.toEqual([]);
    }
    // A move that nobody new can read keeps the history for everyone.
    const kept = await withText(w, "one", "two");
    await agentEdit(w, kept, "one", "three", 1);
    await new Promise((done) => setTimeout(done, 2));
    await admin.mutation(api.docs.pages.move, { docId: kept, place: { kind: "project", projectId: w.team } });
    expect(await member.query(api.docs.history.versions, { docId: kept })).not.toEqual([]);
  });

  it("a move and its Undo leave the history to the team, unless somebody wrote meanwhile", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const member = asMember(w);
    const team: PlaceInput = { kind: "project", projectId: w.team };
    const foreign: PlaceInput = { kind: "project", projectId: w.foreign };
    const wait = () => new Promise((done) => setTimeout(done, 2));
    for (const [there, writes] of [[foreign, false], [company, false], [foreign, true]] as const) {
      const docId = await withText(w, "one", "two");
      await admin.mutation(api.docs.pages.move, { docId, place: team });
      await agentEdit(w, docId, "one", "three", 1);
      await wait();
      await admin.mutation(api.docs.pages.move, { docId, place: there, confirmWider: true });
      if (writes) await agentEdit(w, docId, "three", "only for them", 2);
      await wait();
      await admin.mutation(api.docs.pages.move, { docId, place: team, confirmWider: true });
      expect((await member.query(api.docs.history.versions, { docId })).length > 0).toBe(!writes);
    }
  });

  it("what was deleted while a page was private or locked is not for its new readers", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const member = asMember(w);
    for (const start of ["private", "locked"] as const) {
      const docId = await withText(w, "salary list", "plan");
      if (start === "private") await admin.mutation(api.docs.pages.move, { docId, place: mine });
      else await admin.mutation(api.docs.pages.setAdminsOnly, { docId, adminsOnly: true });
      await agentEdit(w, docId, "salary list", "hello", 1);
      await new Promise((done) => setTimeout(done, 2));
      if (start === "private") await admin.mutation(api.docs.pages.move, { docId, place: company, confirmWider: true });
      else await admin.mutation(api.docs.pages.setAdminsOnly, { docId, adminsOnly: false });
      expect(JSON.stringify(await member.query(api.docs.sync.getSnapshot, { id: docId }))).toContain("hello");
      await expect(member.query(api.docs.sync.getSteps, { id: docId, version: 1 })).rejects.toThrow("Reload");
      await expect(member.mutation(api.docs.sync.submitSteps, { id: docId, version: 1, clientId: "x", steps: [] })).rejects.toThrow("Reload");
      expect(await member.query(api.docs.history.versions, { docId })).toEqual([]);
      expect(await member.query(api.docs.history.changes, { docId })).toEqual([]);
      const [kept] = await admin.query(api.docs.history.versions, { docId });
      const [change] = await admin.query(api.docs.history.changes, { docId });
      expect(await member.query(api.docs.history.version, { versionId: kept._id })).toBeNull();
      await expect(member.mutation(api.docs.history.restore, { versionId: kept._id })).rejects.toThrow("not found");
      await expect(member.mutation(api.docs.history.undo, { changeId: change._id })).rejects.toThrow("not found");
      // An open editor at the present version goes on.
      const m = await new Editor(member, docId, "m").open();
      m.type("plan", "!");
      await m.push();
      expect((await text(w, docId)).text).toBe("hello\nplan!");
      expect(await member.query(api.docs.history.versions, { docId })).toEqual([]);
    }
  });

  it("what an admin wrote in their own Private is not for the page's author", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const member = asMember(w);
    const docId = await member.mutation(api.docs.pages.create, { place: company, title: "Plan" });
    await admin.mutation(api.docs.pages.move, { docId, place: mine });
    await w.t.run((ctx) => editDoc(ctx, auth(w, true), docId, { expectedVersion: 1, markdown: "SALARY" }));
    const { version } = await text(w, docId);
    await agentEdit(w, docId, "SALARY", "ok", version);
    await new Promise((done) => setTimeout(done, 2));
    await admin.mutation(api.docs.pages.move, { docId, place: company, confirmWider: true });
    await expect(member.query(api.docs.sync.getSteps, { id: docId, version: 1 })).rejects.toThrow("Reload");
    expect(await member.query(api.docs.history.changes, { docId })).toEqual([]);
    expect(await member.query(api.docs.history.versions, { docId })).toEqual([]);
    expect(await admin.query(api.docs.history.changes, { docId })).toHaveLength(1);
  });

  it("nobody can tell that a place holds pages they may not open", async () => {
    const w = await world();
    const admin = asAdmin(w);
    for (const title of ["a", "b"]) {
      const docId = await admin.mutation(api.docs.pages.create, { place: company, title });
      await admin.mutation(api.docs.pages.setAdminsOnly, { docId, adminsOnly: true });
    }
    expect(await asMember(w).query(api.docs.pages.children, { place: company, limit: 1 })).toEqual({ rows: [], more: false });
    expect(await admin.query(api.docs.pages.children, { place: company, limit: 1 })).toMatchObject({ more: true });
  });

  it("an agent cannot archive or move its instructions with the page above them", async () => {
    const w = await world();
    const parent = await asAdmin(w).mutation(api.docs.pages.create, { place: company, title: "How we work" });
    const inside = await asAdmin(w).mutation(api.docs.pages.create, { place: company, parentDocId: parent, title: "For agents" });
    await w.t.run((ctx) => ctx.db.patch(inside, { systemKey: "for_agents" }));
    await expect(w.t.run((ctx) => trashDoc(ctx, auth(w, true), parent))).rejects.toThrow("Only people");
    await expect(w.t.run((ctx) => moveDoc(ctx, auth(w, true), parent, { place: { kind: "company" } }, true))).rejects.toThrow("Only people");
  });

  it("a meeting page typed by hand stands among the calls by its day", async () => {
    const w = await world();
    const place = { kind: "project", projectId: w.team } as const;
    const calls = await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), place));
    const call = (at: number) => w.t.run((ctx) => createDoc(ctx, auth(w), { place, parentDocId: calls, title: "Call", call: { source: "granola", at } }));
    const old = await call(1000);
    const typed = await asMember(w).mutation(api.docs.pages.create, { place, parentDocId: calls, title: "Typed" });
    const later = await call(Date.now() + 60_000);
    const { rows } = await asMember(w).query(api.docs.pages.children, { place, parentDocId: calls });
    expect(rows.map((r) => r._id)).toEqual([later, typed, old]);
  });

  it("a page's title reaches nobody through a mention of it", async () => {
    const w = await world();
    const secret = await make(w, mine, "Layoffs in May");
    const docId = await w.t.run((ctx) =>
      createDoc(ctx, auth(w), {
        place: { kind: "company" },
        title: "Notes",
        content: docSchema().nodeFromJSON({ type: "doc", content: [{ type: "paragraph", content: [{ type: "pageMention", attrs: { docId: secret, label: "Layoffs in May" } }] }] }),
      }),
    );
    expect(JSON.stringify(await asMember(w).query(api.docs.sync.getSnapshot, { id: docId }))).not.toContain("Layoffs");
    expect(await w.t.run((ctx) => searchTexts(ctx as unknown as QueryCtx, "Layoffs"))).toEqual([]);
    expect(await asMember(w).query(api.docs.pages.title, { docId: secret })).toBeNull();
    expect((await asAdmin(w).query(api.docs.pages.title, { docId: secret }))?.title).toBe("Layoffs in May");
  });

  it("a project has one calls page, and that of a moved folder is an ordinary page in the new project", async () => {
    const w = await world();
    const admin = asAdmin(w);
    const from = { kind: "project", projectId: w.team } as const;
    const to = { kind: "project", projectId: w.foreign } as const;
    const folder = await make(w, from, "folder");
    const calls = await w.t.run((ctx) => ensureCallsPage(ctx, auth(w), from));
    await expect(admin.mutation(api.docs.pages.duplicate, { docId: calls })).rejects.toThrow("cannot be copied");
    await admin.mutation(api.docs.pages.move, { docId: calls, place: from, parentDocId: folder });
    await admin.mutation(api.docs.pages.move, { docId: folder, place: to, confirmWider: true });
    expect((await admin.query(api.docs.pages.get, { docId: calls }))?.isCalls).toBe(false);
  });

  it("pages stay at most 20 levels deep, also when a branch moves", async () => {
    const w = await world();
    const chain = async (length: number) => {
      const ids: Id<"docs">[] = [];
      for (let i = 0; i < length; i += 1) ids.push(await make(w, company, String(i), ids.at(-1)));
      return ids;
    };
    const long = await chain(15);
    const short = await chain(6);
    await expect(asAdmin(w).mutation(api.docs.pages.move, { docId: short[0], place: company, parentDocId: long[14] })).rejects.toThrow("20 levels");
    await asAdmin(w).mutation(api.docs.pages.move, { docId: short[0], place: company, parentDocId: long[13] });
  });

  it("calls come newest first, a hundred at a time; a big branch is settled in the background", async () => {
    const w = await world();
    const place = { kind: "project", projectId: w.team } as const;
    const calls = await w.t.run(async (ctx) => {
      const parentDocId = await ensureCallsPage(ctx, auth(w), place);
      for (let i = 0; i < 120; i += 1) await createDoc(ctx, auth(w), { place, parentDocId, title: `call ${i} zebra`, call: { source: "granola", at: 1000 + i } });
      return parentDocId;
    });
    const first = await asAdmin(w).query(api.docs.pages.children, { place, parentDocId: calls });
    expect([first.rows.length, first.more, first.rows[0].title]).toEqual([100, true, "call 119 zebra"]);
    const all = await asAdmin(w).query(api.docs.pages.children, { place, parentDocId: calls, limit: 200 });
    expect([all.rows.length, all.more]).toEqual([120, false]);
    vi.useFakeTimers();
    try {
      await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: calls, adminsOnly: true });
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    } finally {
      vi.useRealTimers();
    }
    expect(await w.t.run((ctx) => searchTexts(ctx as unknown as QueryCtx, "zebra"))).toEqual([]);
  });
});

describe("agent changes and their Undo", () => {
  const change = async (w: World, docId: Id<"docs">) => (await asAdmin(w).query(api.docs.history.changes, { docId }))[0];
  const undo = async (w: World, docId: Id<"docs">) => asMember(w).mutation(api.docs.history.undo, { changeId: (await change(w, docId))._id });

  it("takes back a deletion, a repeated word and formatted words, keeping what was typed around them", async () => {
    for (const [from, to] of [["with care ", ""], ["yes", "no"], ["Launch", "__Launch__"], ["Launch with", "Start\n\n- by"]]) {
      const w = await world();
      const docId = await withText(w, "Launch with care yes", "no");
      await agentEdit(w, docId, from, to, 1);
      const m = await new Editor(asMember(w), docId, "m").open();
      m.state = m.state.apply(m.state.tr.insertText(" later", m.state.doc.content.size - 1));
      await m.push();
      await undo(w, docId);
      expect((await text(w, docId)).text, from).toBe("Launch with care yes\nno later");
      expect(await change(w, docId)).toBeUndefined();
    }
  });

  it("two edits in one call are undone one by one, in any order", async () => {
    for (const order of [[0, 1], [1, 0]]) {
      const w = await world();
      const docId = await withText(w, "alpha beta", "gamma");
      await w.t.run((ctx) =>
        editDoc(ctx, auth(w, true), docId, { expectedVersion: 1, edits: [{ oldText: "alpha", newText: "a longer start" }, { oldText: "gamma", newText: "g" }] }),
      );
      const rows = await asAdmin(w).query(api.docs.history.changes, { docId });
      for (const i of order) await asMember(w).mutation(api.docs.history.undo, { changeId: rows[i]._id });
      expect((await text(w, docId)).text).toBe("alpha beta\ngamma");
    }
  });

  it("refuses to undo when somebody wrote into the agent's words", async () => {
    const w = await world();
    const docId = await withText(w, "Launch in May");
    await agentEdit(w, docId, "in May", "after the summer break", 1);
    const m = await new Editor(asMember(w), docId, "m").open();
    m.type("summer", " (August)");
    await m.push();
    await expect(undo(w, docId)).rejects.toThrow("changed since");
    expect((await text(w, docId)).text).toContain("(August)");
  });

  it("refuses to undo a correction of the same length", async () => {
    const w = await world();
    const docId = await withText(w, "Launch on March 12");
    await agentEdit(w, docId, "March 12", "March 26", 1);
    const m = await new Editor(asMember(w), docId, "m").open();
    const at = m.state.doc.textContent.indexOf("26") + 1;
    m.state = m.state.apply(m.state.tr.insertText("27", at, at + 2));
    await m.push();
    await expect(undo(w, docId)).rejects.toThrow("changed since");
    expect((await text(w, docId)).text).toBe("Launch on March 27");
  });

  it("takes back a tick after somebody wrote on in that line", async () => {
    const w = await world();
    const docId = await withText(w, "x");
    await agentEdit(w, docId, "x", "- [ ] Send the files", 1);
    const { version } = await text(w, docId);
    await agentEdit(w, docId, "- [ ] Send", "- [x] Send", version);
    const m = await new Editor(asMember(w), docId, "m").open();
    m.type("files", " today");
    await m.push();
    await undo(w, docId);
    const body = await w.t.run((ctx) => bodyOf(ctx, docId));
    expect(body!.content).toContain('"checked":false');
    expect((await text(w, docId)).text).toContain("Send the files today");
  });

  it("an edit that changes nothing is refused and leaves no trace", async () => {
    const w = await world();
    const docId = await withText(w, "hello");
    await expect(agentEdit(w, docId, "hello", "hello", 1)).rejects.toThrow("changes nothing");
    expect(await change(w, docId)).toBeUndefined();
  });

  it("nothing gets into a brief without a reason and a source", async () => {
    const w = await world();
    const docId = await asAdmin(w).mutation(api.docs.pages.ensureBrief, { place: { kind: "project", projectId: w.team } });
    const run = (input: object) => w.t.run(async (ctx) => editDoc(ctx, auth(w, true), docId, { expectedVersion: (await bodyOf(ctx, docId))!.version, ...input }));
    await expect(run({ append: "x" })).rejects.toThrow("with edits");
    await run({ markdown: "First brief" });
    await expect(run({ markdown: "Another" })).rejects.toThrow("with edits");
    await expect(run({ edits: [{ oldText: "First", newText: "Second" }] })).rejects.toThrow("reason and a source");
  });

  it("agents cannot add, move, rename or archive under “For agents”", async () => {
    const w = await world();
    const place = { kind: "company" } as const;
    const rules = await withText(w, "Rules");
    await w.t.run((ctx) => ctx.db.patch(rules, { systemKey: "for_agents" }));
    const inside = await asAdmin(w).mutation(api.docs.pages.create, { place, parentDocId: rules, title: "How" });
    const other = await asAdmin(w).mutation(api.docs.pages.create, { place, title: "Other" });
    const agent = auth(w, true);
    const refused = (run: (ctx: MutationCtx) => Promise<unknown>) => expect(w.t.run((ctx) => run(ctx as unknown as MutationCtx))).rejects.toThrow("Only people");
    await refused((ctx) => createDoc(ctx, agent, { place, parentDocId: rules, title: "x" }));
    await refused((ctx) => moveDoc(ctx, agent, other, { place, parentDocId: inside }, true));
    await refused((ctx) => moveDoc(ctx, agent, inside, { place }, true));
    await refused((ctx) => renameDoc(ctx, agent, inside, "x"));
    await refused((ctx) => trashDoc(ctx, agent, rules));
    await asAdmin(w).mutation(api.docs.pages.rename, { docId: inside, title: "people can" });
  });
});
