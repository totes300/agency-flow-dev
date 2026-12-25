/// <reference types="vite/client" />
// @vitest-environment node
//
// "Search everything" (docs/prd-docs.md §3, §9): one list, and nothing in it the caller may not open.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { docSchema } from "../../lib/docs/schema";
import { bodyOf, createDoc, ensureBrief, refreshDerived } from "../docs/write";
import type { DocPlace } from "../docs/access";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");
const OTHER_ORG = { subject: "user_other", tokenIdentifier: "test|user_other", org_id: "org_other", org_role: "org:admin" } as never;

async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId: team } = await addProject(w, { teamMembers: [w.memberId] });
  const { projectId: foreign } = await addProject(w, {});
  await w.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("users", { name: "Other", externalId: "user_other", createdAt: now, updatedAt: now });
    const beta = await ctx.db.insert("clients", { orgId: ORG_ID, name: "Beta walrus", currency: "EUR", createdAt: now, updatedAt: now, createdBy: w.userId });
    await ctx.db.patch(foreign, { clientId: beta, name: "Walrus shop" });
    await ctx.db.patch(team, { name: "Walrus site" });
    // The fake search reads the field of every row; the real one passes over rows without it.
    for (const task of await ctx.db.query("tasks").collect()) await ctx.db.patch(task._id, { searchText: task.title });
  });
  const auth = { userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: null as never } as const;
  const page = (place: DocPlace, title: string, ...paragraphs: string[]) =>
    w.t.run(async (ctx) => {
      const s = docSchema();
      const id = await createDoc(ctx, auth, { place, title, content: s.nodes.doc.create(null, paragraphs.map((p) => s.nodes.paragraph.create(null, s.text(p)))) });
      await refreshDerived(ctx, id);
      return id;
    });
  return { ...w, auth, team, foreign, page, asOther: w.t.withIdentity(OTHER_ORG) };
}

const look = (as: ReturnType<typeof asAdmin>, query: string) => as.query(api.searchEverything.results, { query });

describe("search everything", () => {
  it("shows each person only what they may open, of every kind", async () => {
    const w = await world();
    const team = await w.page({ kind: "project", projectId: w.team }, "Team note", "the walrus likes fish");
    const foreign = await w.page({ kind: "project", projectId: w.foreign }, "Walrus secret", "walrus prices");
    const mine = await w.page({ kind: "private", userId: w.userId }, "Mine", "my walrus");
    await asAdmin(w).mutation(api.docs.tasks.create, { docId: foreign, known: [], lines: [{ title: "Feed the walrus", assigneeIds: [] }] });
    const admin = await look(asAdmin(w), "walrus");
    expect(admin.pages.map((p) => p._id).sort()).toEqual([team, foreign, mine].sort());
    expect(admin.places.map((p) => p.name).sort()).toEqual(["Beta walrus", "Walrus shop", "Walrus site"]);
    expect(admin.tasks.map((t) => t.title)).toEqual(["Feed the walrus"]);
    const member = await look(asMember(w), "walrus");
    expect(member.pages.map((p) => p._id)).toEqual([team]);
    expect(member.places.map((p) => p.name)).toEqual(["Walrus site"]);
    expect(member.tasks).toEqual([]);
    expect(await look(w.asOther, "walrus")).toEqual({ places: [], pages: [], tasks: [], incomplete: false });
    await expect(w.t.query(api.searchEverything.results, { query: "walrus" })).rejects.toThrow();
  });

  it("answers with the sentence, and with its line in a transcript", async () => {
    const w = await world();
    const call = await w.page({ kind: "project", projectId: w.team }, "Call", "Talked about photos.");
    await w.t.run(async (ctx) => {
      await ctx.db.insert("docTranscripts", { orgId: ORG_ID, docId: call, text: ["[00:01] Laura: hello", "[00:12] Laura: the stock photos arrive in March", "[00:20] Adam: fine"].join("\n") } as never);
      await refreshDerived(ctx, call);
    });
    const [hit] = (await look(asMember(w), "stock photos")).pages;
    expect(hit).toMatchObject({ _id: call, line: 2, hasAll: true, passage: "[00:12] Laura: the stock photos arrive in March" });
  });

  it("says why a task was found when its title does not", async () => {
    const w = await world();
    const note = await w.page({ kind: "company" }, "Note", "x");
    const [made] = (await asAdmin(w).mutation(api.docs.tasks.create, { docId: note, known: [], lines: [{ title: "Order", assigneeIds: [] }] })) as unknown as string[];
    await w.t.run((ctx) => ctx.db.patch(made as never, { searchText: "Order\nFrom the walrus shop\nsoon" } as never));
    const { tasks } = await look(asAdmin(w), "walrus");
    expect(tasks.map((t) => [t.title, t.passage])).toEqual([["Order", "From the walrus shop"]]);
  });

  it("puts a page with every word before one with some, and a brief before a note", async () => {
    const w = await world();
    const some = await w.page({ kind: "company" }, "Rules", "stock stock stock stock");
    const note = await w.page({ kind: "project", projectId: w.team }, "Note", "stock photos of the factory");
    const brief = await w.t.run((ctx) => ensureBrief(ctx, w.auth, { kind: "project", projectId: w.team }));
    await w.t.run(async (ctx) => {
      const body = await bodyOf(ctx, brief);
      const s = docSchema();
      await ctx.db.patch(body!._id, { content: JSON.stringify(s.nodes.doc.create(null, s.nodes.paragraph.create(null, s.text("We use stock photos"))).toJSON()) });
      await refreshDerived(ctx, brief);
    });
    const { pages } = await look(asAdmin(w), "stock photos");
    expect(pages.map((p) => p._id)).toEqual([brief, note, some]);
  });

  it("finds an inflected word when the whole question finds nothing, still only for those who may read it", async () => {
    const w = await world();
    const team = await w.page({ kind: "project", projectId: w.team }, "Note", "A képeket két héten belül kapjuk meg.");
    const foreign = await w.page({ kind: "project", projectId: w.foreign }, "Other", "A képeket nem kérjük.");
    expect((await look(asAdmin(w), "képek mikor")).pages.map((p) => p._id).sort()).toEqual([team, foreign].sort());
    expect((await look(asMember(w), "képek mikor")).pages.map((p) => p._id)).toEqual([team]);
  });

  it("finds a member's page among many they may not open, and never says that there is more of those", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 0; i < 130; i += 1) {
        const scope = `project:${w.foreign}`;
        const docId = await ctx.db.insert("docs", { orgId: ORG_ID, title: "x", kind: "page", rootKey: scope, scope, projectId: w.foreign, sortKey: `a${i}`, authorId: w.userId, createdAt: now, updatedAt: now, updatedBy: w.userId, happenedAt: now } as never);
        await ctx.db.insert("docTexts", { orgId: ORG_ID, docId, part: "page", audience: "shared", scope, text: "x\nstock photos" });
      }
    });
    const mine = await w.page({ kind: "project", projectId: w.team }, "Mine", "stock photos");
    const { pages, incomplete } = await look(asMember(w), "stock photos");
    expect([pages.map((p) => p._id), incomplete]).toEqual([[mine], false]);
  });

  it("counts pages, not their texts: one with every word comes first however late it is found", async () => {
    const w = await world();
    for (let i = 0; i < 14; i += 1) {
      const call = await w.page({ kind: "project", projectId: w.team }, `Call ${i}`, "stock");
      await w.t.run(async (ctx) => {
        await ctx.db.insert("docTranscripts", { orgId: ORG_ID, docId: call, text: "[00:01] Laura: stock" } as never);
        await refreshDerived(ctx, call);
      });
    }
    const best = await w.page({ kind: "project", projectId: w.team }, "Best", "stock photos");
    const { pages } = await look(asMember(w), "stock photos");
    expect(pages).toHaveLength(12);
    expect(pages[0]._id).toBe(best);
  });
});
