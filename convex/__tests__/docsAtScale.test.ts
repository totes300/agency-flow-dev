/// <reference types="vite/client" />
// @vitest-environment node
//
// Pages in a workspace with many of them, with the read limits of Convex on.
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = import.meta.glob("../**/*.*s");
afterEach(() => void vi.useRealTimers());

async function world() {
  const w = await billingWorld(convexTest({ schema, modules, transactionLimits: true } as never));
  const { projectId } = await addProject(w, { teamMembers: [w.memberId] });
  const docId = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "project", projectId }, title: "Ours" });
  return { ...w, projectId, docId };
}

it("a member finds their last pages behind hundreds of newer ones of other people", async () => {
  const w = await world();
  const { projectId: other } = await addProject(w, { teamMembers: [] });
  await w.t.run(async (ctx) => {
    const page = Object.fromEntries(Object.entries((await ctx.db.get(w.docId))!).filter(([key]) => !key.startsWith("_"))) as Omit<Doc<"docs">, "_id" | "_creationTime">;
    const at = (projectId: typeof other, title: string, updatedAt: number) =>
      ctx.db.insert("docs", { ...page, title, rootKey: `project:${projectId}`, scope: `project:${projectId}`, projectId, updatedAt } as never);
    await at(w.projectId, "Ours, older", page.updatedAt - 1000);
    for (let i = 0; i < 300; i += 1) await at(other, `Theirs ${i}`, page.updatedAt + 1 + i);
  });
  const member = asMember(w);
  expect((await member.query(api.docs.pages.recent, {})).map((row) => row.title)).toEqual(["Ours", "Ours, older"]);
  expect((await member.query(api.docs.pages.find, { query: "" })).map((row) => row.title)).toEqual(["Ours", "Ours, older"]);
}, 60_000);

it("an admin on no team finds the pages of projects behind hundreds of private ones", async () => {
  const w = await world();
  await w.t.run(async (ctx) => {
    const page = Object.fromEntries(Object.entries((await ctx.db.get(w.docId))!).filter(([key]) => !key.startsWith("_"))) as Omit<Doc<"docs">, "_id" | "_creationTime">;
    const place = `private:${w.memberId}`;
    for (let i = 0; i < 300; i += 1) await ctx.db.insert("docs", { ...page, title: `Mine ${i}`, rootKey: place, scope: place, projectId: undefined, privateOf: w.memberId, updatedAt: page.updatedAt + 1 + i } as never);
  });
  expect((await asAdmin(w).query(api.docs.pages.recent, {})).map((row) => row.title)).toEqual(["Ours"]);
  expect((await asAdmin(w).query(api.docs.pages.find, { query: "" })).map((row) => row.title)).toEqual(["Ours"]);
}, 60_000);

it("old edits are dropped also when they are big", async () => {
  const w = await world();
  for (let part = 0; part < 10; part += 1) {
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 20; i += 1) await ctx.db.insert("docSteps", { docId: w.docId, version: part * 20 + i + 1, step: "x".repeat(90_000), clientId: "a" });
    });
  }
  vi.useFakeTimers({ now: Date.now() + 40 * 86_400_000 });
  await w.t.mutation(internal.docs.maintenance.dropOldSteps, {});
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await w.t.run((ctx) => ctx.db.query("docSteps").first())).toBeNull();
}, 60_000);

it("a task made with many sub-tasks can be taken back", async () => {
  const w = await world();
  const lines = Array.from({ length: 80 }, (_, i) => ({ title: `Line ${i}`, assigneeIds: [], ...(i > 0 ? { parent: 0 } : {}) }));
  const taskIds = await asAdmin(w).mutation(api.docs.tasks.create, { docId: w.docId, known: [], lines });
  await asAdmin(w).mutation(api.docs.tasks.undoCreate, { docId: w.docId, taskIds });
  expect(await w.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((task) => task.orgId === ORG_ID && task.title.startsWith("Line")))).toEqual([]);
}, 60_000);
