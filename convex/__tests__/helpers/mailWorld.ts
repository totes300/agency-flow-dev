import type { convexTest } from "convex-test";
import { expect } from "vitest";
import { api } from "../../_generated/api";
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { SaveEmailsInput } from "../../docs/mail/input";
import type { SaveEmailsResult } from "../../lib/mcpWriteResults";
import { ORG_ID, addProject, billingWorld } from "./billingWorld";
import { connectMembers } from "./mcpConnections";
import { statusRow } from "./taskFixtures";

/**
 * A workspace where agents save clients' emails: two clients with a project
 * each (SHOP of Acme, with a team; FARM of Beta, for admins), all kinds of
 * status, and people who may open more or less. The test file makes the
 * `convexTest` instance, as for `billingWorld`.
 */

const CLIENT = "client_grok";
export const NORA = "Nora Field <nora@bakery.test>";
export const ADAM = "Adam <adam@agency.test>";
export const MENU = "Hi Adam,\n\nPlease change the menu on the start page.\n\nThanks, Nora";
export const FOOTER = "Hi Adam,\n\nPlease make the footer smaller too.\n\nNora";

export type Call = SaveEmailsInput & { idempotencyKey?: string };
type Email = NonNullable<Call["emails"]>[number];
type Task = NonNullable<Call["tasks"]>[number];

export async function mailWorld(t: ReturnType<typeof convexTest>) {
  const w = await billingWorld(t);
  const shop = await addProject(w, { code: "SHOP", name: "Shop", teamMembers: [w.memberId] });
  const farm = await addProject(w, { code: "FARM", name: "Farm" });
  const more = await w.t.run(async (ctx) => {
    const now = Date.now();
    const base = { orgId: ORG_ID, createdBy: w.userId };
    const status = {
      Backlog: w.statusId,
      "Next up": await ctx.db.insert("statuses", statusRow({ ...base, name: "Next up", category: "unstarted", isDefault: true })),
      "In progress": await ctx.db.insert("statuses", statusRow({ ...base, name: "In progress", category: "started" })),
      "Waiting for client": await ctx.db.insert("statuses", statusRow({ ...base, name: "Waiting for client", category: "started" })),
      Done: await ctx.db.insert("statuses", statusRow({ ...base, name: "Done", category: "completed", isDefault: true })),
      Cancelled: await ctx.db.insert("statuses", statusRow({ ...base, name: "Cancelled", category: "canceled" })),
    };
    await ctx.db.patch(w.statusId, { name: "Backlog", isDefault: true });
    await ctx.db.patch(w.userId, { name: "Adam", email: "adam@agency.test" });
    await ctx.db.patch(w.memberId, { name: "Mia", email: "mia@agency.test" });
    const person = async (name: string, orgId: string, role: "admin" | "member") => {
      const externalId = `user_${name.toLowerCase()}`;
      const userId = await ctx.db.insert("users", { name, externalId, email: `${name.toLowerCase()}@agency.test`, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId, userId, clerkUserId: externalId, role, joinedAt: now });
      return userId;
    };
    const oscar = await person("Oscar", ORG_ID, "member");
    await person("Zoe", "org_other", "admin");
    const beta = await ctx.db.insert("clients", { ...base, name: "Beta", prefix: "BETA", currency: "EUR", createdAt: now, updatedAt: now });
    await ctx.db.patch(w.clientId, { prefix: "ACME" });
    await ctx.db.patch(farm.projectId, { clientId: beta });
    await ctx.db.patch(shop.taskId, { identifier: "SHOP-1", title: "The menu" });
    await ctx.db.patch(farm.taskId, { identifier: "FARM-1", title: "The barn" });
    await connectMembers(ctx, [CLIENT]);
    return { status, oscar, beta };
  });
  const as = (subject: string, org_id = ORG_ID) => w.t.withIdentity({ subject, issuer: "https://clerk.test", client_id: CLIENT, org_id });
  const admin = as("user_admin");
  await admin.mutation(api.mcp.write.saveTasks, { items: [{ ref: "SHOP-1", assignees: ["me", "mia@agency.test"] }] });
  return {
    ...w,
    ...more,
    shop: shop.projectId,
    farm: farm.projectId,
    menu: shop.taskId,
    barn: farm.taskId,
    /** Agents of an admin, of a member on SHOP's team, of one on no team, and of another workspace. */
    admin,
    mia: as("user_member"),
    oscarsAgent: as("user_oscar"),
    stranger: as("user_zoe", "org_other"),
  };
}
export type MailWorld = Awaited<ReturnType<typeof mailWorld>>;
type Caller = MailWorld["admin"];

export const email = (more: Partial<Email> = {}): Email => ({ id: "m1", from: NORA, to: ADAM, at: "2026-12-01T09:00:00Z", text: MENU, ...more });
export const reply = (more: Partial<Email> = {}): Email => email({ id: "m2", at: "2026-12-02T10:30:00Z", text: FOOTER, ...more });
export const work = (more: Partial<Task> = {}): Task => ({ ref: "SHOP-1", email: "#1", effect: "work", ...more });
/** The first email of a thread of SHOP. */
export const first = (more: Partial<Call> = {}): Call => ({ thread: "gmail:t1", subject: "Our menu", project: "SHOP", emails: [email()], ...more });

export type Saved = SaveEmailsResult & { replayed: boolean };
export const saveEmails = async (as: Caller, call: Call): Promise<Saved> => await as.mutation(api.mcp.write.saveEmails, { clientName: "Grok Bot", ...call });

export const rows = <T extends TableNames>(w: MailWorld, table: T): Promise<Doc<T>[]> => w.t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<T>[]);
export const task = (w: MailWorld, id: Id<"tasks">) => w.t.run(async (ctx) => (await ctx.db.get(id))!);

const WRITTEN = ["docs", "docMessages", "docMessageIds", "docMessageTexts", "docMessageWords", "docTasks", "docExternalRefs", "taskExternalRefs", "tasks", "taskAssignees", "activityLog", "notifications", "taskUserState"] as const;
/** Everything a call can write, to see that it wrote nothing. */
export const everything = async (w: MailWorld) => Object.fromEntries(await Promise.all(WRITTEN.map(async (table) => [table, await rows(w, table)] as const)));

/** Saves, then sends the very same call again without a key, which must write nothing. Answers both. */
export async function twice(w: MailWorld, as: Caller, call: Call): Promise<[Saved, Saved]> {
  const saved = await saveEmails(as, call);
  const before = await everything(w);
  const again = await saveEmails(as, call);
  expect(await everything(w)).toEqual(before);
  return [saved, again];
}

/** The refusal, which must leave nothing behind. */
export async function refused(w: MailWorld, as: Caller, call: Call): Promise<string> {
  const before = await everything(w);
  const said = await saveEmails(as, call).then(
    () => "It was saved.",
    (error: Error & { data?: unknown }) => String(error.data ?? error.message),
  );
  expect(await everything(w)).toEqual(before);
  return said;
}
