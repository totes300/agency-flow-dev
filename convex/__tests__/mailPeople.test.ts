/// <reference types="vite/client" />
// Whom of the clients a name belongs to (docs/mail/people.ts): the answer beside
// every search, for who only knows that "Nora asked for it".
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { asAdmin } from "./helpers/billingWorld";
import { ADAM, email, first, mailWorld, reply, saveEmails, work, type MailWorld } from "./helpers/mailWorld";

const modules = import.meta.glob("../**/*.*s");
const world = () => mailWorld(convexTest(schema, modules));
const named = (as: MailWorld["admin"], query: string) => as.query(api.mcp.search.people, { query });
/** A thread of its own with this writer. */
const wrote = (w: MailWorld, n: number, from: string, more: Parameters<typeof first>[0] = {}) =>
  saveEmails(w.admin, first({ thread: `gmail:p${n}`, subject: `Thread ${n}`, emails: [email({ id: `p${n}`, from, at: `2026-12-${String(n + 9).padStart(2, "0")}T09:00:00Z`, text: `Wish number ${n}.` })], ...more }));

describe("a client's person by the name somebody says", () => {
  it("is found with the client and the tasks of their emails, finished ones too", async () => {
    const w = await world();
    const { tasks } = await saveEmails(w.admin, first({ emails: [email(), reply({ from: ADAM })], tasks: [work(), work({ ref: undefined, title: "Chat button" })] }));
    await w.t.run((ctx) => ctx.db.patch(w.menu, { statusId: w.status.Done, statusCategory: "completed" }));
    const nora = { name: "Nora Field", client: { name: "Acme", ref: "client:ACME" } };
    for (const query of ["Nora", "nora", "Field", "Nora Field", "Nora chat button"]) {
      const people = await named(w.admin, query);
      expect(people).toMatchObject([nora]);
      expect(people[0].tasks).toHaveLength(2);
      expect(people[0].tasks).toEqual(expect.arrayContaining([{ key: "SHOP-1", title: "The menu", status: "Done", archived: false }, expect.objectContaining({ key: tasks[1].key })]));
    }
  });

  it("is no part of a name, no word of a subject, none of us", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ subject: "Fieldwork for Zelda", emails: [email(), reply({ from: ADAM })] }));
    for (const query of ["Nor", "Zelda", "Adam", "bakery", "menu", "", "?!"]) expect(await named(w.admin, query)).toEqual([]);
  });

  it("several: all with that name, the latest first, and only who has every word when somebody has", async () => {
    const w = await world();
    await wrote(w, 1, "Nora Field <nora@bakery.test>");
    await wrote(w, 2, "Nora Kis <nora@farm.test>", { project: "FARM" });
    await wrote(w, 3, "Nora Field <nora@bakery.test>");
    expect((await named(w.admin, "Nora")).map(({ name, client }) => `${name} ${client.ref}`)).toEqual(["Nora Field client:ACME", "Nora Kis client:BETA"]);
    expect((await named(w.admin, "Nora Kis")).map(({ name }) => name)).toEqual(["Nora Kis"]);
    for (let n = 4; n < 12; n += 1) await wrote(w, n, `Nora N${n} <n${n}@bakery.test>`);
    expect(await named(w.admin, "Nora")).toHaveLength(5);
  });

  it("names five tasks at most", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ tasks: Array.from({ length: 7 }, (_, i) => work({ ref: undefined, title: `Wish ${i}` })) }));
    expect((await named(w.admin, "Nora"))[0].tasks).toHaveLength(5);
  });
});

describe("only from what the caller may open", () => {
  it("a member hears of people in the threads of their projects, and of tasks they may open", async () => {
    const w = await world();
    await saveEmails(w.admin, first({ tasks: [work(), work({ ref: undefined, title: "Secret plan", assignees: [] })] }));
    await wrote(w, 1, "Greta Moss <greta@farm.test>", { project: "FARM" });
    expect(await named(w.mia, "Nora")).toMatchObject([{ name: "Nora Field", tasks: [{ key: "SHOP-1" }] }]);
    expect(await named(w.mia, "Greta")).toEqual([]);
    expect(await named(w.oscarsAgent, "Nora")).toEqual([]);
    expect(await named(w.stranger, "Nora")).toEqual([]);
    expect(await named(w.admin, "Greta")).toHaveLength(1);
  });

  it("a locked thread names nobody to a member, an archived one to nobody", async () => {
    const w = await world();
    const { thread } = await saveEmails(w.admin, first());
    await w.t.run((ctx) => ctx.db.patch(thread.docId, { adminsOnly: true, scope: "admins" }));
    expect(await named(w.mia, "Nora")).toEqual([]);
    expect(await named(w.admin, "Nora")).toHaveLength(1);
    await asAdmin(w).mutation(api.docs.pages.archive, { docId: thread.docId });
    expect(await named(w.admin, "Nora")).toEqual([]);
  });
});
