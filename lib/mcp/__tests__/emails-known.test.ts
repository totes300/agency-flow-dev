/// <reference types="vite/client" />
// @vitest-environment node
//
// What agents read of emails and their tasks outside the call that saved them
// (docs/plan-client-emails-build.md, "Trial 1 with agents"): the answer, the
// thread, the task of somebody who cannot open it, and search.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import schema from "@/convex/schema";
import { asAdmin } from "@/convex/__tests__/helpers/billingWorld";
import { ADAM, MENU, email, first, mailWorld, reply, saveEmails, work, type Call, type MailWorld } from "@/convex/__tests__/helpers/mailWorld";
import { renderSaveEmails } from "../email-render";
import type { FetchInclude } from "../limits";
import { renderDocSection, renderRecord, renderTaskSection } from "../render";

const modules = import.meta.glob("../../../convex/**/*.*s");
const ctx = { appOrigin: "https://app.test", timezone: "UTC" };
const world = () => mailWorld(convexTest(schema, modules));
type Caller = MailWorld["admin"];

const answer = async (as: Caller, call: Call) => renderSaveEmails(await saveEmails(as, call), ctx);
const finish = (w: MailWorld, id: Id<"tasks">, name: "Done" | "Cancelled" = "Done") =>
  w.t.run((c) => c.db.patch(id, { statusId: w.status[name], statusCategory: name === "Done" ? "completed" : "canceled", completedAt: Date.now() }));
async function read(as: Caller, ref: string, include: FetchInclude[] = [], offset?: number) {
  const { results } = await as.query(api.mcp.fetch.records, { refs: [ref], include, file: offset === undefined ? undefined : { offset }, now: Date.now() });
  return results[0].ok ? renderRecord(results[0].record, ctx) : `Error: ${results[0].message}`;
}
const find = async (as: Caller, more: { query?: string; status?: string; project?: string; externalRefs?: string[]; overdue?: boolean; mine?: boolean }) =>
  renderTaskSection(await as.query(api.mcp.search.tasks, { offset: 0, limit: 25, due: {}, updated: {}, now: Date.now(), ...more }), ctx);
/** Oscar gets the task, and is not on the project's team. */
const giveOscar = (w: MailWorld) => asAdmin(w).mutation(api.tasks.update, { id: w.menu, assigneeIds: [w.memberId, w.oscar] });

describe("the answer to save_emails", () => {
  it("a task closed since this email is left so; an open one keeps its old words", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ tasks: [work()] }));
    expect(await answer(w.admin, first({ tasks: [work()] }))).not.toContain("dealt with");
    for (const [name, since] of [["Done", "finished"], ["Cancelled", "cancelled"]] as const) {
      await finish(w, w.menu, name);
      const text = await answer(w.admin, first({ tasks: [work()] }));
      expect(text).toContain(`nothing done, status stays ${name}: this email was dealt with before and the task was ${since} since. Leave it so, unless a person asks`);
      expect(text).not.toContain("save_tasks");
    }
    await asAdmin(w).mutation(api.tasks.archive, { id: w.menu });
    expect(await answer(w.admin, first({ tasks: [work()] }))).toContain("the task was archived since");
  });

  it("names the tasks its emails had, those the caller may open and the call does not name", async () => {
    const w = await world();
    const { tasks } = await saveEmails(w.admin, first({ tasks: [work(), work({ ref: undefined, title: "Secret plan", assignees: [] })] }));
    await finish(w, w.menu);
    const all = await answer(w.admin, first());
    expect(all).toContain(`- Tasks from before: #1 is on SHOP-1 "The menu" (Done); #1 is on ${tasks[1].key} "Secret plan" (`);
    expect(all).not.toContain("on no task");
    expect(await answer(w.admin, { thread: "gmail:t1", tasks: [work({ email: "m1" })] })).toContain(`- Tasks from before: the email you named is on ${tasks[1].key}`);
    expect(await answer(w.mia, first())).toMatch(/Tasks from before: #1 is on SHOP-1 "The menu" \(Done\)$/m);
    expect(await answer(w.mia, first({ tasks: [work()] }))).not.toContain("Tasks from before");
    expect(await answer(w.admin, first({ thread: "gmail:t2", emails: [reply({ text: "A new thing." })] }))).not.toContain("Tasks from before");
  });

  it("names at most five of them, and says where the rest is", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ tasks: Array.from({ length: 7 }, (_, i) => work({ ref: undefined, title: `Wish ${i}` })) }));
    const line = (await answer(w.admin, first())).split("\n").find((l) => l.startsWith("- Tasks from before"))!;
    expect(line.match(/#1 is on/g)).toHaveLength(5);
    expect(line).toMatch(new RegExp(`; more: fetch ${thread.docId}$`));
  });

  it("names who works on the task and cannot open the thread", async () => {
    const w = await world();
    expect(await answer(w.admin, first({ tasks: [work()] }))).not.toContain("cannot open");
    await giveOscar(w);
    expect(await answer(w.admin, { thread: "gmail:t1", emails: [reply()], tasks: [work()] })).toContain("· Oscar cannot open this thread: tell the person you work for; an admin can give access");
    // Nobody has to do anything about a finished one.
    await finish(w, w.menu);
    expect(await answer(w.admin, { thread: "gmail:t1", emails: [reply()], tasks: [work()] })).not.toContain("Oscar");
  });

  it("says when the newest email here was, only when this call brought a later one", async () => {
    const w = await world();
    const words = "The newest email here before was of";
    expect(await answer(w.admin, first())).not.toContain(words);
    expect(await answer(w.admin, first())).not.toContain(words);
    expect(await answer(w.admin, first({ emails: [email(), reply()] }))).toContain(`${words} 1 Dec 2026, 09:00 (UTC): send any in between that are missing.`);
    // One that was missing in between.
    expect(await answer(w.admin, first({ emails: [email({ id: "m1b", at: "2026-12-01T15:00:00Z", from: ADAM, text: "Which page?" })] }))).not.toContain(words);
    await saveEmails(w.admin, first({ emails: [reply({ id: "m3", at: "2026-12-04", text: "And the blog." })] }));
    expect(await answer(w.admin, first({ emails: [reply({ id: "m4", at: "2026-12-06T08:00:00Z", text: "Any news?" })] }))).toContain(`${words} 4 Dec 2026: send`);
  });
});

describe("a thread as agents read it", () => {
  it("says under each email which tasks it is on, those the reader may open", async () => {
    const w = await world();
    const { tasks } = await saveEmails(w.admin, first({ emails: [email(), reply(), reply({ id: "m3", at: "2026-12-03T09:00:00Z", text: "Thank you!" })], tasks: [work(), work({ ref: undefined, title: "Footer", email: "#2", assignees: [] })] }));
    await finish(w, w.menu);
    const text = await read(w.admin, "gmail:t1");
    expect(text).toContain("**Nora Field · Dec 1, 2026, 09:00 · client · id m1 · on SHOP-1 (Done)**");
    expect(text).toMatch(new RegExp(`id m2 · on ${tasks[1].key} \\([^)]+\\)\\*\\*`));
    expect(text).toContain("· id m3**");
    const hers = await read(w.mia, "gmail:t1");
    expect(hers).toContain("id m1 · on SHOP-1 (Done)**");
    expect(hers).toContain("id m2**");
    // It moved on to a newer email: the one it was made from still names it, the UI does not.
    await saveEmails(w.admin, { thread: "gmail:t1", tasks: [work({ ref: tasks[1].key, email: "m3" })] });
    expect((await read(w.admin, "gmail:t1")).match(new RegExp(`on ${tasks[1].key}`, "g"))).toHaveLength(2);
    const shown = await asAdmin(w).query(api.docs.mail.queries.thread, { docId: (await saveEmails(w.admin, first())).thread.docId });
    expect(shown?.emails.map((row) => row.tasks.map(({ key }) => key))).toEqual([["SHOP-1"], [], [tasks[1].key]]);
  });

  it("reads on at the same place, whatever happens to a task meanwhile", async () => {
    const w = await world();
    const long = (n: number) => `${`Line of email ${n}. `.repeat(900)}END${n}`;
    const emails = [1, 2, 3, 4].map((n) => email({ id: `l${n}`, at: `2026-12-0${n}T09:00:00Z`, text: long(n) }));
    const { thread } = await saveEmails(w.admin, first({ emails, tasks: [work({ email: "l1" })] }));
    const part = async (offset?: number) => {
      const { results } = await w.admin.query(api.mcp.fetch.records, { refs: [thread.docId], include: [], file: offset === undefined ? undefined : { offset }, now: Date.now() });
      if (!results[0].ok || results[0].record.type !== "doc") throw new Error("no page");
      return results[0].record.summary;
    };
    const before = await part(20_000);
    await finish(w, w.menu);
    await saveEmails(w.admin, first({ thread: thread.docId, tasks: [work({ ref: undefined, title: "Another", email: "l1", besides: ["SHOP-1"] })], emails: [] }));
    expect(await part(20_000)).toEqual(before);
    expect(before?.text).toContain("id l3");
  });
});

describe("a task whose email the reader cannot open", () => {
  const SAID = /A client's email came for this task, in a thread you cannot open\. .*ask who gave you the task or an admin of the workspace for access\. Do not start or close the task/;

  it("says that there is one and whom to ask, and nothing of it", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ subject: "Bakery menu", emails: [email(), reply()], tasks: [work({ quote: "change the menu" })] }));
    await giveOscar(w);
    const text = await read(w.oscarsAgent, "SHOP-1", ["context"]);
    expect(text).toMatch(SAID);
    expect(text).not.toMatch(/Bakery|Nora|bakery\.test|2026-12-0|Dec 1|start page|change the menu|2 emails|t1/);
    expect(text).not.toContain("Nothing is written about this yet.\n\nA client");
    // Who can open it reads it instead, and another workspace not even the task.
    for (const as of [w.admin, w.mia]) {
      const theirs = await read(as, "SHOP-1", ["context"]);
      expect(theirs).toContain(MENU.split("\n")[2]);
      expect(theirs).not.toMatch(SAID);
    }
    expect(await read(w.stranger, "SHOP-1", ["context"])).toMatch(/^Error: .*not found/);
  });

  it("says it of a sub-task too, and not of a task without an email or with an archived thread", async () => {
    const w = await world();
    await giveOscar(w);
    expect(await read(w.oscarsAgent, "SHOP-1", ["context"])).not.toMatch(SAID);
    const { thread } = await saveEmails(w.admin, first({ tasks: [work()] }));
    const { items } = await w.admin.mutation(api.mcp.write.saveTasks, { items: [{ title: "Draw it", parent: "SHOP-1", assignees: ["oscar@agency.test"] }] });
    expect(await read(w.oscarsAgent, items[0].identifier, ["context"])).toMatch(SAID);
    await asAdmin(w).mutation(api.docs.pages.archive, { docId: thread.docId });
    expect(await read(w.oscarsAgent, "SHOP-1", ["context"])).not.toMatch(SAID);
  });
});

describe("search", () => {
  const LEFT = /finished or cancelled .* not shown/;

  it("says how many finished tasks the default left out, and only then", async () => {
    const w = await world();
    await w.t.run(async (c) => {
      await c.db.patch(w.menu, { searchText: "The menu" });
      await c.db.patch(w.barn, { searchText: "The barn" });
    });
    expect(await find(w.admin, { query: "menu" })).not.toMatch(LEFT);
    await finish(w, w.menu);
    const text = await find(w.admin, { query: "menu" });
    expect(text).toContain('no matches\n1 finished or cancelled one is not shown: status "any" shows them.');
    for (const status of ["any", "open", "Done"]) expect(await find(w.admin, { query: "menu", status })).not.toMatch(LEFT);
    expect(await find(w.admin, { query: "barn" })).not.toMatch(LEFT);
    expect(await find(w.admin, { query: "menu", overdue: true })).not.toMatch(LEFT);
    // A list of a project, an assignee or everything counts them too.
    expect(await find(w.admin, { project: "SHOP" })).toMatch(LEFT);
    expect(await find(w.admin, { project: "FARM" })).not.toMatch(LEFT);
    expect(await find(w.admin, {})).toMatch(LEFT);
    expect(await find(w.mia, { mine: true })).toMatch(LEFT);
    // Nobody is told of one they cannot open.
    expect(await find(w.oscarsAgent, { query: "menu" })).not.toMatch(LEFT);
    expect(await find(w.stranger, { query: "menu" })).not.toMatch(LEFT);
  });

  it("finds a thread by its outside id, with the tasks of its emails", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ tasks: [work(), work({ ref: undefined, title: "Secret plan", assignees: [] })] }));
    await finish(w, w.menu);
    const text = await find(w.admin, { externalRefs: ["gmail:t1"] });
    expect(text).toContain(`gmail:t1 is also a page: fetch ${thread.docId}`);
    expect(text).toMatch(/The menu[\s\S]*Secret plan|Secret plan[\s\S]*The menu/);
    const hers = await find(w.mia, { externalRefs: ["gmail:t1"] });
    expect(hers).toContain("The menu");
    expect(hers).not.toContain("Secret plan");
    await giveOscar(w);
    // He works on the task, but the page is not his to know of.
    const his = await find(w.oscarsAgent, { externalRefs: ["gmail:t1"] });
    expect(his).toContain("no matches");
    expect(his).not.toContain(thread.docId);
    const pages = async (as: Caller) => renderDocSection(await as.query(api.mcp.search.docs, { offset: 0, limit: 25, externalRefs: ["gmail:t1"] }), ctx);
    expect(await pages(w.admin)).toContain("Our menu");
    for (const as of [w.oscarsAgent, w.stranger]) expect(await pages(as)).not.toContain("Our menu");
    expect(await find(w.admin, { externalRefs: ["gmail:none"] })).not.toContain("is also a page");
  });
});
