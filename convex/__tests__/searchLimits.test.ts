/// <reference types="vite/client" />
// @vitest-environment node
//
// What a search asks of Convex, which its answers cannot show here: that an
// answer "not found" is asked again once somebody writes the words
// (docs/notice.ts), and that many full places stay under Convex's limits.
// The fake backend keeps no answers and has no limits; both were seen on a
// real one (docs/plan-client-emails-build.md §8, phase 4d).
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import schema from "../schema";
import { docReader } from "../docs/access";
import { findInCalls, findInThreads } from "../docs/mail/find";
import { peopleNamed } from "../docs/mail/people";
import { searchPages } from "../docs/search";
import { phraseOf } from "../../lib/docs/phrase";
import { ORG_ID, addProject, billingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");
const PLACES = 50;

type Asked = { table: string; index: string; words: string; filters: string };

/** `ctx`, and every full-text search asked through it. */
function listening(ctx: QueryCtx): { ctx: QueryCtx; asked: Asked[] } {
  const asked: Asked[] = [];
  const watch = <T extends object>(target: T, hear: (method: string, args: unknown[]) => void): T =>
    new Proxy(target, {
      get(from, key) {
        const value: unknown = Reflect.get(from, key);
        if (typeof value !== "function") return value;
        if (key !== "search" && key !== "eq") return value.bind(from);
        return (...args: unknown[]) => {
          hear(key, args);
          return watch(value.apply(from, args), hear);
        };
      },
    });
  const query = (table: string) => {
    const chain = (ctx.db.query as (name: string) => object)(table);
    return new Proxy(chain, {
      get(from, key) {
        const value = Reflect.get(from, key);
        if (typeof value !== "function") return value;
        if (key !== "withSearchIndex") return value.bind(from);
        return (index: string, build: (q: object) => unknown) =>
          value.call(from, index, (q: object) => {
            const one: Asked = { table, index, words: "", filters: "" };
            asked.push(one);
            return build(watch(q, (method, [field, given]) => (method === "search" ? (one.words = String(given)) : (one.filters += ` ${field}=${given}`))));
          });
      },
    });
  };
  return { ctx: { ...ctx, db: new Proxy(ctx.db, { get: (db, key) => (key === "query" ? query : Reflect.get(db, key)?.bind?.(db) ?? Reflect.get(db, key)) }) }, asked };
}

/** Searches of one index with more than one set of filters, without the read beside them that notices new rows. */
function deaf(asked: readonly Asked[]): string[] {
  return [...new Set(asked.map(({ table, index }) => `${table}.${index}`))].flatMap((name) => {
    const all = asked.filter(({ table, index }) => `${table}.${index}` === name);
    if (new Set(all.map(({ filters }) => filters)).size < 2) return [];
    const isHeard = ({ table, words }: Asked) => asked.some((other) => other.table === table && other.index === "search_any" && other.words === words && other.filters === ` orgId=${ORG_ID}`);
    return all.filter((one) => !isHeard(one)).map(({ words }) => `${name} "${words}"`);
  });
}

async function world(projects = 2) {
  const w = await billingWorld(convexTest({ schema, modules } as never));
  const teams: Id<"projects">[] = [];
  for (let i = 0; i < projects; i += 1) teams.push((await addProject(w, { teamMembers: [w.memberId] })).projectId);
  const admin = { userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: null as never } as AuthContext;
  const member = { ...admin, userId: w.memberId, orgRole: "member", isAdmin: false } as AuthContext;
  /** A page in a project, its search text, and emails with these words. */
  const page = (projectId: Id<"projects">, more: { title?: string; parentDocId?: Id<"docs">; text?: string; emails?: string[] } = {}) =>
    w.t.run(async (ctx) => {
      const [now, scope] = [Date.now(), `project:${projectId}`];
      const docId = await ctx.db.insert("docs", { orgId: ORG_ID, title: more.title ?? "x", kind: "page", rootKey: scope, scope, projectId, parentDocId: more.parentDocId, sortKey: "a", authorId: w.userId, createdAt: now, updatedAt: now, updatedBy: w.userId, happenedAt: now });
      if (more.text) await ctx.db.insert("docTexts", { orgId: ORG_ID, docId, part: "page", audience: "shared", scope, text: `x\n${more.text}` });
      for (const text of more.emails ?? []) {
        const messageId = await ctx.db.insert("docMessages", { orgId: ORG_ID, docId, externalId: "", from: "Nora <nora@bakery.test>", at: now, ours: false, snippet: text, chars: text.length, hash: text });
        await ctx.db.insert("docMessageWords", { orgId: ORG_ID, docId, messageId, audience: "shared", scope, text });
      }
      return docId;
    });
  return { ...w, teams, admin, member, page };
}

describe("words found nowhere are noticed once they are written", () => {
  it("every group of searches on one index has the read that sees all new rows", async () => {
    const w = await world();
    const calls = await w.page(w.teams[0], { title: "Calls and emails" });
    const threads = [await w.page(w.teams[0], { emails: ["hello"] }), await w.page(w.teams[0], { emails: ["hello"] })];
    const ask = async (question: (ctx: QueryCtx) => Promise<unknown>) =>
      await w.t.run(async (real) => {
        const { ctx, asked } = listening(real);
        await question(ctx);
        expect(asked.length).toBeGreaterThan(0);
        return deaf(asked);
      });
    for (const auth of [w.admin, w.member]) {
      for (const within of [undefined, w.teams.map((id) => `project:${id}`)]) {
        expect(await ask((ctx) => searchPages(ctx, auth, docReader(ctx, auth), { search: "walrus fish", limit: 10, within }))).toEqual([]);
      }
      expect(await ask((ctx) => peopleNamed(ctx, auth, "Walrus"))).toEqual([]);
      expect(await ask(async (ctx) => findInCalls(ctx, docReader(ctx, auth), (await ctx.db.get(calls))!, phraseOf("walrus")!))).toEqual([]);
    }
    expect(await ask(async (ctx) => findInThreads(ctx, await Promise.all(threads.map(async (id) => (await ctx.db.get(id))!)), phraseOf("walrus")!))).toEqual([]);
  });

  it("nothing of a closed page that read meets is in the answer", async () => {
    const w = await world();
    const { projectId: closed } = await addProject(w, {});
    await w.page(closed, { title: "Secret", text: "the walrus", emails: ["the walrus"] });
    const found = await w.t.run((ctx) => searchPages(ctx, w.member, docReader(ctx, w.member), { search: "walrus", limit: 10 }));
    expect(found).toEqual({ hits: [], incomplete: false });
  });
});

describe("a word that is everywhere", () => {
  it("in many full places of a member finds something in each, and says that it did not read all", async () => {
    const w = await world(PLACES);
    for (const team of w.teams) await w.page(team, { emails: Array.from({ length: 50 }, () => "the website") });
    const { hits, incomplete } = await w.t.run((ctx) => searchPages(ctx, w.member, docReader(ctx, w.member), { search: "website", limit: 40 }));
    expect([new Set(hits.map(({ doc }) => doc.scope)).size, incomplete]).toEqual([PLACES, true]);
  });

  it("in a thousand threads and calls of one place leaves room for both", async () => {
    const w = await world(1);
    const calls = await w.page(w.teams[0], { title: "Calls and emails" });
    for (let i = 0; i < 1_001; i += 1) await w.page(w.teams[0], { parentDocId: calls, emails: ["the website"] });
    for (let i = 0; i < 500; i += 1) await w.page(w.teams[0], { parentDocId: calls, text: "the website" });
    const found = await w.t.run(async (ctx) => findInCalls(ctx, docReader(ctx, w.admin), (await ctx.db.get(calls))!, phraseOf("website")!));
    // 1,000 emails, each with its page and its sender, are 3,000 reads; 400 calls with their pages 800.
    expect([found.total, found.otherCount, found.incomplete]).toEqual([1_000, 400, true]);
  });
});
