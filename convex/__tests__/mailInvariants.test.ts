/// <reference types="vite/client" />
// @vitest-environment node

// What holds of the clients' emails whatever happens, in any order and through
// every way in: agents (save_emails, save_tasks, save_docs), people in Docs and
// in comments, moves, lost access, and threads of the old shape with their
// conversion. Each sequence comes from its number: MAIL_SEED=17 runs only that
// one, MAIL_SEQUENCES=2000 that many, from MAIL_SEED on.

import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { docReader } from "../docs/access";
import { clientOf } from "../docs/links";
import type { AuthContext } from "../lib/auth";
import schema from "../schema";
import { userCanReadTask } from "../tasks/access";
import { isMail } from "../../lib/docs/mail";
import { ORG_ID, asAdmin } from "./helpers/billingWorld";
import { ADAM, everything, FOOTER, mailWorld, MENU, NORA, rows, saveEmails, type Call } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const STEPS = 45;
const { MAIL_SEED, MAIL_SEQUENCES = MAIL_SEED ? 1 : 40 } = process.env;
const SEEDS = Array.from({ length: Number(MAIL_SEQUENCES) }, (_, i) => Number(MAIL_SEED ?? 1) + i);

/** Mulberry32: the same numbers for the same seed. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return { upTo, chance: (p: number) => next() < p, pick: <T>(from: readonly T[]): T => from[upTo(from.length)] };
}

const BEN = "Ben <ben@bakery.test>";
const NINE = "2026-12-01T09:00:00Z";
/** One email as two mailboxes and agents tell it, and others that are easily taken for it. */
const EMAILS: NonNullable<Call["emails"]> = [
  { id: "m1", from: NORA, to: ADAM, at: NINE, text: MENU },
  { id: "hers-1", from: NORA, to: ADAM, at: "2026-12-01T09:00:20Z", text: `${MENU}\n\nSent from my phone` },
  { from: NORA, to: ADAM, at: NINE, text: MENU },
  { id: "#1", from: NORA, to: ADAM, at: NINE, text: MENU },
  { id: "m1", from: NORA, to: ADAM, at: "2026-12-01", text: MENU },
  { id: "1", from: NORA, to: ADAM, at: "2026-12-01T09:00:40Z", text: "Hi Adam, the address on the invoice is wrong, please change it." },
  { id: "1", from: NORA, to: ADAM, at: NINE, text: MENU },
  { id: "1", from: NORA, to: ADAM, at: "2026-12-01", text: FOOTER },
  { id: "1", from: BEN, to: ADAM, at: NINE, text: "Thanks!" },
  { id: "b2", from: BEN, to: ADAM, at: "2026-12-01T10:00:00Z", text: "Thanks!" },
  { id: "b2", from: BEN, to: ADAM, at: NINE, text: "Thanks!" },
  { from: BEN, to: ADAM, at: "2026-12-01T09:00:30Z", text: "Thanks!" },
  { from: NORA, to: ADAM, at: "2026-12-01T09:01:10Z", text: MENU },
  { id: "late", from: NORA, to: ADAM, at: "2026-12-01T09:01:20Z", text: `${MENU}\n\nSent from my phone` },
  { id: "m2", from: NORA, to: ADAM, at: "2026-12-02T10:30:00Z", text: FOOTER },
  { id: "m2", from: NORA, to: ADAM, at: "2026-12-02T10:30:00Z", text: `${FOOTER}\n\nOn Tue, Dec 1, 2026 at 9:00 AM Nora <nora@bakery.test> wrote:\n\n> Please change the menu on the start page.` },
  { id: "a1", from: ADAM, to: NORA, at: "2026-12-02T12:00:00Z", text: "Hi Nora, both are on their way." },
];
const THREADS = ["gmail:t1", "gmail:t2", "gmail:hers"];
const PROJECTS = ["SHOP", "FARM"];
const TITLES = ["Change the menu", "Make the footer smaller", "Fix the address"];

type Caller = "admin" | "mia";
type Kept = { by: Caller; name: string; call: () => Promise<unknown> };

async function sequence(seed: number) {
  const { upTo, chance, pick } = dice(seed);
  const w = await mailWorld(convexTest(schema, modules));
  const log: string[] = [];
  /** Links between two clients that a person made by moving one of the two. */
  const moved = new Set<Id<"docTasks">>();
  const kept: Kept[] = [];
  /** Calls of the admin without a key, while their emails are where they were. */
  let sent: Call[] = [];
  let keys = 0;

  const threads = async () => (await rows(w, "docs")).filter((page) => isMail(page.call?.source));
  const anyTask = async () => pick(await rows(w, "tasks"));
  const keyOf = async () => (await anyTask()).identifier ?? "SHOP-1";
  const acrossClients = () =>
    w.t.run(async (ctx) => {
      const across: Doc<"docTasks">[] = [];
      for (const link of await ctx.db.query("docTasks").collect()) {
        const [page, task] = [await ctx.db.get(link.docId), await ctx.db.get(link.taskId)];
        if (!page || !task || !isMail(page.call?.source)) continue;
        const [one, other] = [await clientOf(ctx, page), await clientOf(ctx, { projectId: task.projectId })];
        if (one && other && one !== other) across.push(link);
      }
      return across;
    });

  /** Names of what the caller cannot open now, in what they are told; but not what they said themselves. */
  const closedIn = async (by: Caller, told: string, said = "") => {
    const role = (await rows(w, "orgMembers")).find(({ userId }) => userId === (by === "admin" ? w.userId : w.memberId))!;
    const auth = { orgId: ORG_ID, userId: role.userId, isAdmin: role.role === "admin" } as AuthContext;
    return await w.t.run(async (ctx) => {
      const names: string[] = [];
      for (const task of await ctx.db.query("tasks").collect()) if (!(await userCanReadTask(ctx, task, auth))) names.push(task.identifier!, task._id);
      const reader = docReader(ctx, auth);
      for (const page of await ctx.db.query("docs").collect()) if (!(await reader.canRead(page))) names.push(page._id);
      return names.filter((name) => new RegExp(`\\b${name}\\b`).test(told) && !new RegExp(`\\b${name}\\b`).test(said));
    });
  };

  /** Runs one step: it is done as a whole, or refused in words and nothing is written. */
  const attempt = async (name: string, by: Caller, said: unknown, run: () => Promise<unknown>): Promise<boolean> => {
    const before = await everything(w);
    log.push(`${by} ${name} ${JSON.stringify(said, (key, value) => (key === "emails" ? value.map(({ id, at, text }: (typeof EMAILS)[number]) => `${id} ${at} ${text.slice(-24)}`) : value))}`);
    try {
      const told = await run();
      expect(await closedIn(by, JSON.stringify(told ?? null), JSON.stringify(said)), "told of what is closed").toEqual([]);
      return true;
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      log.push(`  refused: ${String(error.data)}`);
      expect(await everything(w), "a refusal wrote something").toEqual(before);
      expect(await closedIn(by, String(error.data), JSON.stringify(said)), "a refusal names what is closed").toEqual([]);
      return false;
    }
  };
  const noChange = async (what: string, call: () => Promise<unknown>) => {
    const before = await everything(w);
    await call().catch((error) => {
      // A made-up id on an email with only a day, whose text has grown since: it cannot be told any more which one is meant.
      if (!(error instanceof ConvexError && /is already on another email of this thread/.test(String(error.data)))) throw error;
    });
    expect(await everything(w), what).toEqual(before);
  };
  const agent = (): Caller => (chance(0.7) ? "admin" : "mia");
  /** A call of an agent with a key, which is kept to be repeated later. */
  const withKey = async (name: string, by: Caller, said: object, run: (key: string) => Promise<unknown>) => {
    const key = `key-${(keys += 1)}`;
    if (!(await attempt(name, by, said, () => run(key)))) return;
    kept.push({ by, name, call: () => run(key) });
    await noChange(`${name} with its key again`, () => run(key));
  };
  const someThread = async () => {
    const pages = await threads();
    return pages.length > 0 && chance(0.4) ? pick(pages)._id : pick(THREADS);
  };

  const steps: Record<string, () => Promise<unknown>> = {
    saveEmails: async () => {
      const by = agent();
      const emails = Array.from({ length: 1 + upTo(3) }, () => pick(EMAILS));
      const call: Call = {
        thread: chance(0.8) ? await someThread() : undefined,
        project: chance(0.8) ? pick(PROJECTS) : undefined,
        subject: "Our menu",
        emails,
        tasks: await Promise.all(
          Array.from({ length: upTo(3) }, async () => ({
            ...(chance(0.5) ? { ref: await keyOf() } : { title: pick(TITLES) }),
            email: chance(0.7) ? `#${1 + upTo(emails.length)}` : (pick(emails).id ?? "#1"),
            effect: pick(["work", "note"] as const),
          })),
        ),
      };
      // Without a key too, it adds nothing the second time.
      if (await attempt("save_emails", by, call, () => saveEmails(w[by], call))) {
        await noChange("save_emails again", () => saveEmails(w[by], call));
        if (by === "admin") sent.push(call);
      }
      if (chance(0.5)) await withKey("save_emails", by, call, (idempotencyKey) => saveEmails(w[by], { ...call, idempotencyKey }));
    },
    saveTasks: async () => {
      const by = agent();
      const item = {
        ...(chance(0.6) ? { ref: await keyOf() } : { title: pick(TITLES), project: pick(PROJECTS) }),
        ...(chance(0.5) ? { source: { ref: await someThread(), ...(chance(0.3) ? { email: pick(EMAILS).id } : {}) } } : {}),
        ...(chance(0.5) ? { externalRefs: [`${pick(THREADS)}${pick(["", "#2"])}`] } : {}),
      };
      await withKey("save_tasks", by, item, (idempotencyKey) => w[by].mutation(api.mcp.write.saveTasks, { items: [item], idempotencyKey }));
    },
    saveDocs: async () => {
      const by = agent();
      const { id = "none", at, from, to, text } = pick(EMAILS);
      const item = { title: "Notes", project: pick(PROJECTS), externalRefs: [pick(THREADS)], ...(chance(0.6) ? { emails: [{ id, at, from, to, text }] } : {}) };
      await withKey("save_docs", by, item, (idempotencyKey) => w[by].mutation(api.mcp.write.saveDocs, { items: [item], idempotencyKey }));
    },
    taskInDocs: async () => {
      const page = pick(await threads());
      if (!page) return;
      const lines = [{ title: pick(TITLES), assigneeIds: [], ...(chance(0.6) ? { parent: (await anyTask())._id } : {}) }];
      await attempt("task in Docs", "admin", { docId: page._id, lines }, () => asAdmin(w).mutation(api.docs.tasks.create, { docId: page._id, lines, known: [] }));
    },
    taskFromComment: async () => {
      const page = pick(await threads());
      if (!page) return;
      const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Somebody should do this" }] }] };
      await attempt("comment", "admin", { docId: page._id }, () => asAdmin(w).mutation(api.docs.comments.start, { docId: page._id, content }));
      const comments = await rows(w, "docComments");
      if (comments.length === 0) return;
      const commentId = pick(comments)._id;
      await attempt("task from a comment", "admin", { commentId }, () => asAdmin(w).mutation(api.docs.comments.createTask, { commentId, title: pick(TITLES), assigneeIds: [] }));
    },
    move: async () => {
      const before = new Set((await rows(w, "docTasks")).map(({ _id }) => _id));
      const projectId = pick([w.shop, w.farm]);
      // A call that names no thread is placed by its tasks: after a move it means another client's.
      sent = [];
      const pages = await threads();
      if (pages.length > 0 && chance(0.5)) {
        const args = { docId: pick(pages)._id, place: { kind: "project" as const, projectId }, confirmWider: true };
        await attempt("move the page", "admin", args, () => asAdmin(w).mutation(api.docs.pages.move, args));
      } else if (chance(0.3)) {
        const item = { ref: await keyOf(), project: pick(PROJECTS) };
        await attempt("move the task through an agent", "admin", item, () => w.admin.mutation(api.mcp.write.saveTasks, { items: [item] }));
      } else {
        const args = { id: (await anyTask())._id, projectId };
        await attempt("move the task", "admin", args, () => asAdmin(w).mutation(api.tasks.update, args));
      }
      for (const { _id } of await acrossClients()) if (before.has(_id)) moved.add(_id);
    },
    access: async () => {
      log.push("access changes");
      if (chance(0.5)) await w.t.run((ctx) => ctx.db.patch(w.shop, { teamMembers: chance(0.5) ? [w.memberId] : [] }));
      else await attempt("assign", "admin", {}, async () => void (await asAdmin(w).mutation(api.tasks.update, { id: (await anyTask())._id, assigneeIds: chance(0.5) ? [w.userId, w.memberId] : [w.userId] })));
    },
    /** Back to how emails were kept before this release: the text on the row, or only on the page. */
    makeOld: async () => {
      const isOld = new Set((await rows(w, "docBodies")).filter(({ part }) => part === "synced").map(({ docId }) => docId));
      const page = pick((await threads()).filter(({ _id }) => !isOld.has(_id)));
      if (!page) return;
      const isOneText = chance(0.4);
      // The ids of other mailboxes are forgotten here, as nothing real forgets them.
      sent = [];
      log.push(`old ${page._id} ${isOneText}`);
      await w.t.run(async (ctx) => {
        const mails = (await ctx.db.query("docMessages").collect()).filter(({ docId }) => docId === page._id);
        for (const table of ["docMessageTexts", "docMessageWords", "docMessageIds"] as const) {
          for (const row of (await ctx.db.query(table).collect()) as (Doc<typeof table> & { text?: string })[]) {
            if (row.docId !== page._id) continue;
            if (table === "docMessageTexts" && !isOneText) await ctx.db.patch(row.messageId!, { text: row.text, hash: undefined, snippet: undefined, chars: undefined, ours: undefined });
            await ctx.db.delete(row._id);
          }
        }
        if (isOneText) {
          for (const { _id } of mails) await ctx.db.delete(_id);
          for (const link of await ctx.db.query("docTasks").collect()) if (link.docId === page._id) await ctx.db.patch(link._id, { messageId: undefined, effect: undefined, made: undefined });
          const content = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Please change the menu." }] }] });
          await ctx.db.insert("docBodies", { orgId: ORG_ID, docId: page._id, part: "synced", content, version: 1, editedBy: w.userId, editedAt: 1, keptAt: 1 });
        }
        await ctx.db.patch(page._id, { call: { source: "Email", at: page.call!.at, from: NORA, people: ADAM, ...(isOneText ? {} : { emails: mails.length }) } });
      });
    },
    convert: async () => {
      log.push("convert");
      expect((await w.t.action(internal.docs.mail.backfill.run, { dryRun: false })).broken).toEqual([]);
    },
    repeat: async () => {
      if (kept.length === 0) return;
      const { by, name, call } = pick(kept);
      await attempt(`repeats ${name}`, by, "", () => noChange(`${name} repeated later`, call));
    },
    /** Whatever came in between, the same emails make no second task. */
    sendAgain: async () => {
      if (sent.length === 0) return;
      const count = async () => [(await rows(w, "docMessages")).length, (await rows(w, "tasks")).length];
      const before = await count();
      const call = pick(sent);
      if (await attempt("sends emails again", "admin", call, () => saveEmails(w.admin, call))) expect(await count(), "sent again later").toEqual(before);
    },
    /** An admin's answers are an admin's only. */
    demoted: async () => {
      const { _id } = (await rows(w, "orgMembers")).find(({ userId }) => userId === w.userId)!;
      const ofAdmin = kept.filter(({ by }) => by === "admin");
      if (ofAdmin.length === 0) return;
      await w.t.run((ctx) => ctx.db.patch(_id, { role: "member" }));
      await expect(pick(ofAdmin).call()).rejects.toThrow(/its answer is not repeated/);
      await w.t.run((ctx) => ctx.db.patch(_id, { role: "admin" }));
    },
  };
  const often = ["saveEmails", "saveEmails", "saveEmails", "saveTasks", "saveTasks", "repeat", ...Object.keys(steps)];

  const check = async () => {
    expect((await acrossClients()).filter(({ _id }) => !moved.has(_id)), "an email on another client's task").toEqual([]);
    const links = (await rows(w, "docTasks")).map(({ docId, taskId }) => `${docId} ${taskId}`);
    expect(new Set(links).size, "a pair linked twice").toBe(links.length);
    const mails = await rows(w, "docMessages");
    const ids = [...mails.map(({ docId, externalId }) => [docId, externalId]), ...(await rows(w, "docMessageIds")).map(({ docId, externalId }) => [docId, externalId])].filter(([, id]) => id).map(String);
    expect(new Set(ids).size, "an id twice in a thread").toBe(ids.length);
    for (const page of await threads()) if (page.call!.emails !== undefined) expect(page.call!.emails, "the count of a thread").toBe(mails.filter(({ docId }) => docId === page._id).length);
  };

  try {
    for (let i = 0; i < STEPS; i += 1) {
      await steps[pick(often)]();
      await check();
    }
    await steps.convert();
    await check();
  } catch (error) {
    throw new Error(`Sequence ${seed}, after:\n${log.slice(-14).join("\n")}`, { cause: error });
  }
  return log;
}

describe("the clients' emails, whatever happens", () => {
  it.each(SEEDS)("sequence %i", async (seed) => {
    await sequence(seed);
  }, 30_000);
});
