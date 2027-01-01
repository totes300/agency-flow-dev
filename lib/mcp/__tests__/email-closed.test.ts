/// <reference types="vite/client" />
// @vitest-environment node
//
// Somebody works on a task and may not open the thread its email is in
// (docs/plan-client-emails-build.md §4, rule 10). Every place where the app or
// an agent's tool speaks to them says at most that there is an email: no
// sender, subject, words, time, address, id or page of it.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import schema from "@/convex/schema";
import { ORG_ID, asAdmin } from "@/convex/__tests__/helpers/billingWorld";
import { email, first, mailWorld, reply, saveEmails, work, type Call, type MailWorld } from "@/convex/__tests__/helpers/mailWorld";
import { renderClientPeople } from "../email-render";
import { renderChanges, renderDocSection, renderInbox, renderRecord, renderTaskSection } from "../render";

const modules = import.meta.glob("../../../convex/**/*.*s");
const ctx = { appOrigin: "https://app.test", timezone: "UTC" };
const QUOTE = "Please change the menu on the start page.";
const page = { offset: 0, limit: 25 };

let posted: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-20T09:00:00Z") });
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  posted = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    posted.push(String(init.body));
    return new Response("ok");
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Oscar is on the task, and the thread is locked for admins; the client wrote twice, and the second email opened the task again. */
async function world() {
  const w = await mailWorld(convexTest(schema, modules));
  await asAdmin(w).mutation(api.tasks.update, { id: w.menu, assigneeIds: [w.memberId, w.oscar] });
  await w.t.run(async (c) => {
    for (const [id, searchText] of [[w.menu, "The menu"], [w.barn, "The barn"]] as const) await c.db.patch(id, { searchText });
  });
  await asAdmin(w).action(api.webhooks.create, { url: "https://agent.example.com/hook" });
  const call = first({ subject: "Bakery opening", tasks: [work({ quote: QUOTE })] });
  const { thread } = await saveEmails(w.admin, call);
  await w.t.run((c) => c.db.patch(w.menu, { statusId: w.status.Done, statusCategory: "completed" }));
  await saveEmails(w.admin, { thread: "gmail:t1", emails: [reply()], tasks: [work({ quote: "make the footer smaller" })] });
  await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: thread.docId, adminsOnly: true });
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...w, docId: thread.docId, call, oscarsApp: w.t.withIdentity({ subject: "user_oscar", org_id: ORG_ID, org_role: "org:member" }) };
}
type World = Awaited<ReturnType<typeof world>>;

/** All that this email is known by. `docId`: its page. */
const secrets = (docId: string) => [/Bakery|Nora|Field|bakery\.test/i, /start page|footer|change the menu|Thanks/i, /2026-12-0[12]|(?:Dec|December) [12]\b|\b[12] Dec|10:30/, new RegExp(`${Date.parse(email().at)}|${Date.parse(reply().at)}`), new RegExp(docId)];
const revealed = (text: string, docId: string) => secrets(docId).flatMap((secret) => text.match(secret)?.[0] ?? []);

/** What each place says, as data and as an agent reads it. */
async function places(w: World, as: MailWorld["admin"], app: MailWorld["admin"]): Promise<Record<string, unknown[]>> {
  const now = Date.now();
  const tasks = (more: object) => as.query(api.mcp.search.tasks, { ...page, due: {}, updated: {}, now, ...more });
  const docs = (more: object) => as.query(api.mcp.search.docs, { ...page, ...more });
  const { results } = await as.query(api.mcp.fetch.records, { refs: ["SHOP-1"], include: ["context", "comments", "activity"], now });
  const inbox = await as.query(api.mcp.fetch.inbox, { includeRead: true, limit: 50, now });
  const changes = await as.query(api.mcp.fetch.changes, { excludeSelf: false, includeText: true, limit: 50, now });
  const people = [];
  for (const query of ["Nora", "Nora Field"]) people.push(await as.query(api.mcp.search.people, { query }));
  const finds = [await tasks({ query: "menu" }), await tasks({ query: "footer" }), await tasks({ externalRefs: ["gmail:t1"] })];
  const pages = [await docs({ query: "bakery" }), await docs({ query: "footer" }), await docs({ externalRefs: ["gmail:t1"] })];
  return {
    task: [results, results[0].ok ? renderRecord(results[0].record, ctx) : ""],
    inbox: [inbox, renderInbox(inbox, ctx), await app.query(api.notifications.listInbox, {})],
    changes: [changes, renderChanges(changes, ctx)],
    activity: [await app.query(api.activityLog.byTask, { taskId: w.menu }), await app.query(api.activityLog.latestForTask, { taskId: w.menu })],
    screens: [await app.query(api.docs.mail.queries.ofTask, { taskId: w.menu }), await app.query(api.docs.mail.queries.thread, { docId: w.docId })],
    people: [people, people.map(renderClientPeople)],
    search: [finds, finds.map((found) => renderTaskSection(found, ctx)), pages, pages.map((found) => renderDocSection(found, ctx))],
  };
}

describe("who works on a task and cannot open its email's thread", () => {
  it("reads nothing of the email in any place, and that there is one where it matters", async () => {
    const w = await world();
    const closed = await places(w, w.oscarsAgent, w.oscarsApp);
    for (const [place, said] of Object.entries(closed)) expect([place, revealed(JSON.stringify(said), w.docId)]).toEqual([place, []]);
    expect(closed.task[1]).toContain("in a thread you cannot open");
    expect(JSON.stringify(closed.inbox)).toContain("client_email");
    expect(closed.people[0]).toEqual([[], []]);
    // The same places tell who may open it: so the check above looks for the right things.
    await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: w.docId, adminsOnly: false });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    const open = await places(w, w.oscarsAgent, w.oscarsApp);
    for (const place of ["task", "inbox", "screens", "people", "search"]) expect([place, revealed(JSON.stringify(open[place]), w.docId)]).not.toEqual([place, []]);
  });

  it("gets refusals that repeat only what the call itself said", async () => {
    const w = await world();
    const calls: Call[] = [{ thread: "gmail:t1", tasks: [work({ email: "m1" })] }, { thread: "gmail:t1", emails: [email({ text: "x", from: "a@b.test" })] }, { thread: w.docId, tasks: [work({ email: "m1" })] }];
    const said: string[] = [];
    const refused = (sent: Promise<unknown>) => sent.then(() => said.push("saved"), (error: Error & { data?: unknown }) => said.push(String(error.data ?? error.message)));
    for (const call of calls) await refused(saveEmails(w.oscarsAgent, call));
    for (const item of [{ title: "Menu", externalRefs: ["gmail:t1"] }, { title: "Menu", source: { ref: "gmail:t1", email: "m1" } }, { ref: "SHOP-1", source: { ref: "gmail:t1" } }, { ref: "gmail:t1", title: "Menu" }]) {
      await refused(w.oscarsAgent.mutation(api.mcp.write.saveTasks, { items: [item] }));
    }
    expect(said).toHaveLength(7);
    expect(said).not.toContain("saved");
    for (const [i, text] of said.entries()) expect([i, revealed(text.replaceAll(w.docId, ""), w.docId)]).toEqual([i, []]);
    expect(said.join("\n")).not.toContain("The menu");
  });

  it("and what leaves the app in webhooks has nothing of it either", async () => {
    const w = await world();
    const sent = posted.map((body) => JSON.parse(body));
    expect(sent.filter(({ event }) => event === "email_added")).toHaveLength(2);
    expect(revealed(posted.join("\n"), w.docId)).toEqual([]);
  });
});
