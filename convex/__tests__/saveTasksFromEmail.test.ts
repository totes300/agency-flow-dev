/// <reference types="vite/client" />
// A new task from a client's email is made by save_emails only
// (docs/plan-client-emails-build.md §4, rule 4): what save_tasks refuses, what
// the refusal says, and what goes on working.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { SaveTaskItem } from "../lib/mcpSaveTasks";
import schema from "../schema";
import { ORG_ID, asAdmin } from "./helpers/billingWorld";
import { everything, first, mailWorld, reply, rows, saveEmails, task, twice, work, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const world = () => mailWorld(convexTest(schema, modules));
type Caller = MailWorld["admin"];

const save = (as: Caller, ...items: SaveTaskItem[]) => as.mutation(api.mcp.write.saveTasks, { items });
const make = (as: Caller, more: SaveTaskItem) => save(as, { title: "Chat button", project: "SHOP", ...more });
/** The refusal, which leaves nothing behind. */
async function refusal(w: MailWorld, as: Caller, more: SaveTaskItem): Promise<string> {
  const before = await everything(w);
  const said = await make(as, more).then(
    () => "It was saved.",
    (error: Error & { data?: unknown }) => String(error.data ?? error.message),
  );
  expect(await everything(w)).toEqual(before);
  return said;
}
/** A card older agents made, before save_emails. */
const carries = (w: MailWorld, taskId: Id<"tasks">, ref: string) => w.t.run((ctx) => ctx.db.insert("taskExternalRefs", { orgId: ORG_ID, taskId, ref, createdAt: 1 }));

describe("a new task that says it comes from an email", () => {
  it("not saved here: is refused with the call to send instead, whichever field names it", async () => {
    const w = await world();
    const said = await refusal(w, w.admin, { externalRefs: ["gmail:t9"] });
    expect(said).toBe(
      'Item 1 (Chat button): A task from a client\'s email is made by save_emails. Send: save_emails {"thread": "gmail:t9", "project": "SHOP", "emails": [<every email of it that is not here>], "tasks": [{"title": "Chat button", "email": "<its id>", "effect": "work"}]}. Description, dates and sub-tasks go on it after that, with save_tasks and its key. Nothing was saved.',
    );
    const ways: SaveTaskItem[] = [{ source: { ref: "gmail:t9", quote: "a chat button" } }, { source: { ref: "gmail:t9", email: "m1" } }, { externalRefs: ["slack:1", "GMAIL:t9#2"] }];
    for (const more of ways) expect(await refusal(w, w.admin, more)).toBe(said);
    for (const service of ["outlook", "email", "e-mail"]) expect(await refusal(w, w.admin, { externalRefs: [`${service}:t9`] })).toContain(`"thread": "${service}:t9"`);
    expect(said).not.toContain("search");
    // What it says to send is what save_emails takes.
    const [saved] = await twice(w, w.admin, first({ thread: "gmail:t9", tasks: [work({ ref: undefined, title: "Chat button", email: "m1" })] }));
    expect(saved.tasks[0].created).toBe(true);
  });

  it("saved here: is refused with the thread's tasks, finished and archived ones too, and what to do about them", async () => {
    const w = await world();
    const { thread, tasks } = await saveEmails(w.admin, first({ tasks: [work(), work({ ref: undefined, title: "A chat button" })] }));
    await w.t.run((ctx) => ctx.db.patch(w.menu, { statusId: w.status.Done, statusCategory: "completed" }));
    await asAdmin(w).mutation(api.tasks.archive, { id: tasks[1].id });
    const names = `SHOP-1 "The menu" (Done), ${tasks[1].key} "A chat button" (archived)`;
    const said = await refusal(w, w.admin, { externalRefs: ["gmail:t1"] });
    expect(said).toContain(`This thread has: ${names}. The same request, in other words or finished: make no task. Tell the person`);
    expect(said).toContain('Another request: save_emails {"thread": "gmail:t1", "emails"');
    for (const ref of ["gmail:t1", thread.docId, `doc:${thread.docId}`]) {
      for (const source of [{ ref }, { ref, quote: "change the menu" }, { ref, email: "m77" }]) expect(await refusal(w, w.admin, { source })).toContain(names);
    }
  });

  it("names at most five of its tasks", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first({ tasks: Array.from({ length: 7 }, (_, i) => work({ ref: undefined, title: `Wish ${i}` })) }));
    const said = await refusal(w, w.admin, { externalRefs: ["gmail:t1"] });
    expect(said.match(/"Wish \d"/g)).toHaveLength(5);
    expect(said).toContain(`more in fetch ${thread.docId}`);
  });

  it("in a thread the caller cannot open: the same words as for one that is not here", async () => {
    const w = await world();
    const none = await refusal(w, w.oscarsAgent, { project: undefined, externalRefs: ["gmail:t1"] });
    await saveEmails(w.admin, first({ tasks: [work()] }));
    expect(await refusal(w, w.oscarsAgent, { project: undefined, externalRefs: ["gmail:t1"] })).toBe(none);
    expect(await refusal(w, w.oscarsAgent, { project: undefined, source: { ref: "gmail:t1", email: "m1" } })).toBe(none);
    expect(await refusal(w, w.stranger, { project: undefined, externalRefs: ["gmail:t1"] })).toBe(none);
    // Hers: the thread, and of its tasks those she may open.
    await saveEmails(w.admin, first({ tasks: [work({ ref: undefined, title: "Secret plan", assignees: [], besides: ["SHOP-1"] })] }));
    const hers = await refusal(w, w.mia, { externalRefs: ["gmail:t1"] });
    expect(hers).toContain('SHOP-1 "The menu"');
    expect(hers).not.toContain("Secret");
  });

  it("with a playbook: the way is the saved email as source, and that way works", async () => {
    const w = await world();
    const said = await refusal(w, w.admin, { playbook: "LAUNCH", externalRefs: ["gmail:t1"] });
    expect(said).toContain('send save_emails without tasks, then this again with "source": {"ref": "gmail:t1", "email": "<its id>"}');
    await saveEmails(w.admin, first());
    const { items } = await make(w.admin, { source: { ref: "gmail:t1", email: "m1" } });
    expect(items[0].action).toBe("created");
    expect(await refusal(w, w.admin, { title: "Again", source: { ref: "gmail:t1", email: "m1" } })).toContain(`This email has a task already: ${items[0].identifier}`);
  });
});

describe("what goes on working", () => {
  it("a source that names a saved email exactly, also beside the ref of its thread, and not beside another's", async () => {
    const w = await world();
    await saveEmails(w.admin, first());
    const source = { ref: "gmail:t1", email: "m1" };
    expect(await refusal(w, w.admin, { source, externalRefs: ["gmail:t2"] })).toContain('"thread": "gmail:t2"');
    const { items } = await make(w.admin, { source, externalRefs: ["gmail:t1"] });
    expect(items[0].action).toBe("created");
    expect((await rows(w, "docTasks")).map(({ taskId }) => taskId)).toHaveLength(1);
  });

  it("a task that is there: found by the ref, or given one", async () => {
    const w = await world();
    await carries(w, w.menu, "gmail:t5");
    expect((await save(w.admin, { title: "The menu, bigger", externalRefs: ["gmail:t5", "gmail:t5#1"] })).items[0]).toMatchObject({ action: "updated", matchedRef: "gmail:t5" });
    expect((await task(w, w.menu)).title).toBe("The menu, bigger");
    expect((await save(w.admin, { ref: "SHOP-1", externalRefs: ["gmail:t6"] })).items[0].action).toBe("updated");
    await saveEmails(w.admin, first());
    expect((await save(w.admin, { ref: "SHOP-1", source: { ref: "gmail:t1", quote: "change the menu" } })).items[0].action).toBe("updated");
  });

  it("sub-tasks of a task that came from the same thread, by its link or its ref, and of no other", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ tasks: [work()] }));
    const step: SaveTaskItem = { project: undefined, parent: "SHOP-1" };
    for (const [i, more] of ([{ externalRefs: ["gmail:t1#1"] }, { source: { ref: "gmail:t1", quote: "change the menu" } }] as SaveTaskItem[]).entries()) {
      expect((await make(w.admin, { ...step, title: `Step ${i}`, ...more })).items[0].action).toBe("created");
    }
    expect(await refusal(w, w.admin, { ...step, externalRefs: ["gmail:t2#1"] })).toContain("is made by save_emails");
    await carries(w, w.barn, "gmail:old");
    expect((await make(w.admin, { ...step, parent: "FARM-1", externalRefs: ["gmail:old#1"] })).items[0].action).toBe("created");
    expect(await refusal(w, w.admin, { ...step, parent: "FARM-1", externalRefs: ["gmail:older#1"] })).toContain("is made by save_emails");
  });

  it("refs of other services, and pages that keep no emails", async () => {
    const w = await world();
    const externalRefs = ["slack:1718.22", "linear:ENG-4", "granola:a1", "gmailish:1"];
    expect((await make(w.admin, { externalRefs })).items[0].action).toBe("created");
    const { items } = await w.admin.mutation(api.mcp.write.saveDocs, { items: [{ title: "Kickoff", project: "SHOP", externalRefs: ["granola:k"], call: { source: "Granola", at: "2026-12-01T09:00:00Z" }, summary: "- Launch" }] });
    for (const ref of ["granola:k", items[0].docId]) expect((await make(w.admin, { title: ref, source: { ref, quote: "Launch" } })).items[0].action).toBe("created");
  });

  it("and an email that is nowhere is looked for by its ref, never as a page", async () => {
    const w = await world();
    const said = await save(w.admin, { ref: "SHOP-1", source: { ref: "gmail:t9" } }).catch((error: Error) => error.message);
    expect(said).toMatch(/gmail:t9 not found\. search \{"external_ref": "gmail:t9".*save_emails/);
    expect(said).not.toContain('types ["doc"]');
    expect(await save(w.admin, { ref: "SHOP-1", source: { ref: "granola:none" } }).catch((error: Error) => error.message)).toContain('Use search with types ["doc"]');
  });

  it("a second email on the task goes on by save_emails", async () => {
    const w = await world();
    const { tasks } = await saveEmails(w.admin, first({ tasks: [work({ ref: undefined, title: "Chat button" })] }));
    const [next] = await twice(w, w.admin, { thread: "gmail:t1", emails: [reply()], tasks: [work({ ref: tasks[0].key })] });
    expect(next.tasks[0]).toMatchObject({ created: false, link: "moved" });
  });
});

describe("a new task whose source is a task", () => {
  it("is refused with that task's status and what to do about it", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.menu, { statusId: w.status.Done, statusCategory: "completed" }));
    const said = await refusal(w, w.admin, { source: { ref: "SHOP-1", quote: "change the menu" } });
    expect(said).toBe(
      'Item 1 (Chat button): source names the page a task came from, and SHOP-1 "The menu" (Done) is a task. The same request, in other words or finished: make no task. Tell the person which task it is and its status; only they say whether a finished one opens again. Another request: leave source out. Nothing was saved.',
    );
    for (const ref of ["shop-1", w.menu]) expect(await refusal(w, w.admin, { source: { ref } })).toBe(said);
  });

  it("says nothing of a task that the caller may not open", async () => {
    const w = await world();
    const hidden = await refusal(w, w.mia, { source: { ref: "FARM-1" } });
    expect(hidden).not.toContain("is a task. The same");
    expect(hidden).not.toContain((await task(w, w.barn)).title);
    expect(await refusal(w, w.admin, { source: { ref: "FARM-1" } })).toContain("FARM-1");
  });
});
