import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { findOrgMembership, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, isTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { formatHoursShort, formatInvoiceIdentifier, formatMinor, formatShortDate, formatWeekday, invoiceUrlSegment } from "../../lib/format";
import { buildProjectBillingPeriods } from "../lib/billing/projectPeriods";
import { isClosedCategory, PRIORITY_LABELS } from "../tasks/model";
import { appOrigin } from "../webhooks";
import { daysBetween, type Facts, type Named, type Recipient, type SubjectRef } from "./model";

/** What a workflow reads: what its run is about, the org's day, and the people a step is for. */

type Ctx = QueryCtx | MutationCtx;

export async function orgTimezone(ctx: Ctx, orgId: string): Promise<string> {
  const timezone = (await getOrgSettings(ctx, orgId))?.timezone;
  return timezone && isTimezone(timezone) ? timezone : ORG_TIMEZONE_FALLBACK;
}

/** The org's calendar day at a moment, and the timezone it was read in. */
export type Day = { now: number; today: string; timezone: string };

export async function orgDay(ctx: Ctx, orgId: string, now: number): Promise<Day> {
  const timezone = await orgTimezone(ctx, orgId);
  return { now, today: getDateInTimezone(now, timezone), timezone };
}

const url = (path: string): string => `${appOrigin() ?? ""}${path}`;
export const taskPath = (identifier: string): string => `/tasks/${encodeURIComponent(identifier)}`;
export const taskLink = (identifier: string): string => url(taskPath(identifier));

// ─── The subject ─────────────────────────────────────────────────────────────

/** What a run is about, without reading what its texts and conditions need. */
export type SubjectHead = {
  ref: SubjectRef;
  /** As people see it in lists; `path` is its page in the app. */
  record: { key: string; title: string; path: string | null };
  /** What "nothing has changed" compares. */
  stamp: string;
  task: Doc<"tasks"> | null;
  client: Doc<"clients"> | null;
  projectId: Id<"projects"> | undefined;
  /** Whom "assignees" means. */
  people: readonly Id<"users">[];
};
export type Subject = SubjectHead & { facts: Facts };

/** Nobody moved the task or its due date. */
export const taskStamp = ({ statusId, statusChangedAt, dueDate }: Doc<"tasks">): string => [statusId, statusChangedAt, dueDate].join("|");

type Known = Pick<Facts, "texts" | "choices"> & Partial<Facts>;
/** `facts` reads the rest: a client's week or a retainer's period takes many rows. */
type About = Omit<SubjectHead, "ref"> & { facts: (day: Day) => Promise<Known> };
const NOTHING = { stamp: "", task: null, client: null, projectId: undefined, people: [] };

/** The subject as it is now, or why there is nothing to run for any more. `stamp` only inside a run. */
export async function loadSubject(ctx: Ctx, orgId: string, ref: SubjectRef, day: Day, stamp?: string): Promise<Subject | string> {
  const about = await aboutOf(ctx, orgId, ref);
  if (typeof about === "string") return about;
  const facts = { dueDate: null, daysLate: 0, level: null, ...(await about.facts(day)), today: day.today, unchanged: stamp === undefined ? null : stamp === about.stamp };
  return { ref, ...about, facts };
}

/** The same in a few reads, for who only asks whether it is still there. */
export async function findSubject(ctx: Ctx, orgId: string, ref: SubjectRef): Promise<SubjectHead | string> {
  const about = await aboutOf(ctx, orgId, ref);
  return typeof about === "string" ? about : { ref, ...about };
}

async function aboutOf(ctx: Ctx, orgId: string, ref: SubjectRef): Promise<About | string> {
  switch (ref.kind) {
    case "task": {
      const task = await ctx.db.get(ref.id);
      if (!task || task.orgId !== orgId) return "The task was deleted.";
      return task.archivedAt ? "The task was archived." : await aboutTask(ctx, task);
    }
    case "invoice":
      return await aboutInvoice(ctx, orgId, ref);
    case "project":
      return await aboutRetainer(ctx, orgId, ref);
    case "client":
      return await aboutClient(ctx, orgId, ref);
    case "member":
      return await aboutMember(ctx, orgId, ref);
    case "moment":
      return { ...NOTHING, record: { key: formatShortDate(ref.day), title: "Set time", path: null }, facts: async ({ today }) => ({ texts: { date: formatShortDate(today) }, choices: {} }) };
    case "request":
      return { ...NOTHING, record: { key: "Request", title: ref.data[0]?.value.slice(0, 60) ?? "Without data", path: null }, facts: async () => ({ texts: Object.fromEntries(ref.data.map(({ key, value }) => [key, value])), choices: {} }) };
  }
}

type RefOf<K extends SubjectRef["kind"]> = Extract<SubjectRef, { kind: K }>;

/** A row of the org; one of another org counts as missing. */
async function own<T extends "statuses" | "projects" | "clients" | "labels" | "invoices">(ctx: Ctx, orgId: string, id: Id<T> | undefined): Promise<Doc<T> | null> {
  const row = id ? ((await ctx.db.get(id)) as (Doc<T> & { orgId: string }) | null) : null;
  return row?.orgId === orgId ? row : null;
}

const named = (row: { _id: string; name: string } | null): Named[] => (row ? [{ id: row._id, name: row.name }] : []);
const namesOf = (list: readonly Named[]): string => list.map(({ name }) => name).join(", ");

const clientTexts = async (ctx: Ctx, client: Doc<"clients"> | null) => ({ client: client?.name ?? "", contact: client ? ((await mainContact(ctx, client))?.name ?? "") : "" });

/** A test asks for a task as a step would leave it, so this takes the row. */
export async function aboutTask(ctx: Ctx, task: Doc<"tasks">): Promise<About> {
  const { orgId } = task;
  const client = await own(ctx, orgId, task.clientId);
  const path = taskPath(task.identifier);
  return {
    record: { key: task.identifier, title: task.title, path },
    stamp: taskStamp(task),
    task,
    client,
    projectId: task.projectId,
    people: task.assigneeIds,
    facts: async ({ today, timezone }) => {
      const status = await own(ctx, orgId, task.statusId);
      const project = await own(ctx, orgId, task.projectId);
      const labels = (await Promise.all(task.labelIds.map((id) => own(ctx, orgId, id)))).flatMap(named);
      const assignees = (await membersOf(ctx, orgId, task.assigneeIds)).flatMap(named);
      const isLate = task.dueDate !== undefined && !isClosedCategory(task.statusCategory);
      const daysLate = isLate ? Math.max(0, daysBetween(task.dueDate!, today)) : 0;
      return {
        texts: {
          title: task.title,
          key: task.identifier,
          link: url(path),
          status: status?.name ?? "",
          priority: PRIORITY_LABELS[task.priority],
          project: project?.name ?? "",
          ...(await clientTexts(ctx, client)),
          assignee: namesOf(assignees),
          due: task.dueDate ? formatShortDate(task.dueDate) : "",
          daysLate: String(daysLate),
          daysInStatus: String(Math.max(0, daysBetween(getDateInTimezone(task.statusChangedAt ?? task.createdAt, timezone), today))),
        },
        choices: {
          status: named(status),
          category: [{ id: task.statusCategory, name: task.statusCategory }],
          priority: [{ id: String(task.priority), name: PRIORITY_LABELS[task.priority] }],
          project: named(project),
          client: named(client),
          assignee: assignees,
          label: labels,
        },
        dueDate: task.dueDate ?? null,
        daysLate,
      };
    },
  };
}

async function aboutInvoice(ctx: Ctx, orgId: string, { id, unpaid }: RefOf<"invoice">): Promise<About | string> {
  const invoice = await own(ctx, orgId, id);
  if (!invoice) return "The invoice was deleted.";
  if (invoice.status === "void") return "The invoice was voided.";
  if (unpaid && invoice.status !== "invoiced") return invoice.status === "paid" ? "The invoice is paid." : "The invoice is a draft again.";
  const client = await own(ctx, orgId, invoice.clientId);
  const number = formatInvoiceIdentifier(invoice.prefix, invoice.number);
  const path = `/invoices/${invoiceUrlSegment(invoice)}`;
  return {
    ...NOTHING,
    record: { key: number, title: client?.name ?? "", path },
    stamp: [invoice.status, invoice.dueDate].join("|"),
    client,
    projectId: invoice.projectId,
    facts: async ({ today }) => {
      const project = await own(ctx, orgId, invoice.projectId);
      const daysLate = invoice.status === "invoiced" && invoice.dueDate ? Math.max(0, daysBetween(invoice.dueDate, today)) : 0;
      return {
        texts: {
          number,
          amount: formatMinor(invoice.totalMinor, invoice.currency),
          due: invoice.dueDate ? formatShortDate(invoice.dueDate) : "",
          daysLate: String(daysLate),
          ...(await clientTexts(ctx, client)),
          project: project?.name ?? "",
          link: url(path),
        },
        choices: { client: named(client), project: named(project) },
        dueDate: invoice.dueDate ?? null,
        daysLate,
      };
    },
  };
}

export const isLiveRetainer = (project: Doc<"projects">): boolean => project.billingType === "retainer" && project.retainerStatus !== "inactive" && !project.archivedAt;

async function aboutRetainer(ctx: Ctx, orgId: string, { id, day }: RefOf<"project">): Promise<About | string> {
  const project = await own(ctx, orgId, id);
  if (!project || !isLiveRetainer(project)) return "The retainer has ended.";
  const client = await own(ctx, orgId, project.clientId);
  if (!client) return "The client was deleted.";
  const path = `/projects/${id}`;
  return {
    ...NOTHING,
    record: { key: project.code, title: project.name, path },
    client,
    projectId: id,
    facts: async ({ timezone }) => {
      const roundingMinutes = (await getOrgSettings(ctx, orgId))?.roundingMinutes ?? 1;
      const { periods, currentKey } = await buildProjectBillingPeriods(ctx, orgId, project, client.currency, { todayStr: day, roundingMinutes, timezone });
      const period = periods.find(({ key }) => key === currentKey);
      const [used, included] = [period?.usageMinutes ?? 0, period?.includedMinutes ?? 0];
      const percent = included > 0 ? Math.floor((used / included) * 100) : null;
      return {
        texts: {
          project: project.name,
          ...(await clientTexts(ctx, client)),
          period: period?.label ?? "",
          used: formatHoursShort(used),
          included: formatHoursShort(included),
          left: formatHoursShort(Math.max(0, included - used)),
          percent: percent === null ? "" : `${percent}%`,
          link: url(path),
        },
        choices: { client: named(client), project: named(project) },
        level: period && percent !== null ? { value: percent, of: period.start } : null,
      };
    },
  };
}

const WEEK_MS = 7 * 86_400_000;
const DONE_SCAN = 1_000;
const DONE_SHOWN = 50;
/** Leaves room for the words around it: an email holds 5,000. */
const DONE_LENGTH = 3_000;

async function aboutClient(ctx: Ctx, orgId: string, { id, at }: RefOf<"client">): Promise<About | string> {
  const client = await own(ctx, orgId, id);
  if (!client || client.archivedAt) return client ? "The client was archived." : "The client was deleted.";
  const path = `/clients/${id}`;
  return {
    ...NOTHING,
    record: { key: "", title: client.name, path },
    client,
    facts: async () => ({ texts: { ...(await clientTexts(ctx, client)), doneTasks: await doneTasks(ctx, client, at), link: url(path) }, choices: { client: named(client) } }),
  };
}

/** What was done for a client in the week before a moment, a line each. */
async function doneTasks(ctx: Ctx, { _id, orgId }: Doc<"clients">, at: number): Promise<string> {
  const closed = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_completedAt", (q) => q.eq("orgId", orgId).gte("completedAt", at - WEEK_MS).lte("completedAt", at))
    .take(DONE_SCAN);
  const done = closed.filter((task) => task.clientId === _id && task.statusCategory === "completed" && !task.parentTaskId && !task.archivedAt);
  const lines: string[] = [];
  let length = 0;
  for (const { title } of done.slice(0, DONE_SHOWN)) {
    length += title.length + 3;
    if (length > DONE_LENGTH) break;
    lines.push(`• ${title}`);
  }
  if (done.length > lines.length) lines.push(`and ${done.length - lines.length} more`);
  return lines.join("\n");
}

const MY_TIME = "/my-time";

async function aboutMember(ctx: Ctx, orgId: string, { id, day }: RefOf<"member">): Promise<About | string> {
  const [user] = await membersOf(ctx, orgId, [id]);
  if (!user) return "This person is no longer in the workspace.";
  return {
    ...NOTHING,
    record: { key: formatShortDate(day), title: user.name, path: null },
    people: [id],
    facts: async () => {
      const entries = await ctx.db
        .query("timeEntries")
        .withIndex("by_userId_date", (q) => q.eq("userId", id).eq("date", day))
        .collect();
      const minutes = entries.filter((entry) => entry.orgId === orgId).reduce((sum, entry) => sum + entry.durationMinutes, 0);
      return { texts: { person: user.name, day: formatWeekday(day), tracked: formatHoursShort(minutes), link: url(MY_TIME) }, choices: { assignee: named(user) }, level: { value: minutes, of: day } };
    },
  };
}

/** What an Inbox note is about, and its page for whoever may open it: admins, and for a day of time only the person. */
export function noteAbout({ ref, record, task }: Pick<SubjectHead, "ref" | "record" | "task">) {
  if (task) return { task };
  const title = [record.key, record.title].filter(Boolean).join(" · ");
  return {
    about: ({ userId, isAdmin }: { userId: Id<"users">; isAdmin: boolean }) => {
      const page = ref.kind === "member" ? userId === ref.id && MY_TIME : isAdmin && record.path;
      return { title, path: page || null };
    },
  };
}

const CONTACTS_READ = 50;

/** The primary contact of a client, or its first one. */
export async function mainContact(ctx: Ctx, client: Doc<"clients">): Promise<Doc<"clientContacts"> | null> {
  const contacts = await ctx.db
    .query("clientContacts")
    .withIndex("by_clientId", (q) => q.eq("clientId", client._id))
    .take(CONTACTS_READ);
  return contacts.find((contact) => contact.isPrimary) ?? contacts[0] ?? null;
}

/** The users who are members of the org now, in the order given. */
export async function membersOf(ctx: Ctx, orgId: string, userIds: readonly Id<"users">[]): Promise<Doc<"users">[]> {
  const members: Doc<"users">[] = [];
  for (const id of new Set(userIds)) {
    const user = await ctx.db.get(id);
    if (user && !user.deletedAt && (await findOrgMembership(ctx, orgId, user.externalId))) members.push(user);
  }
  return members;
}

export async function recipientsOf(ctx: Ctx, orgId: string, to: Recipient, people: readonly Id<"users">[], ownerId: Id<"users">): Promise<Doc<"users">[]> {
  return await membersOf(ctx, orgId, to.kind === "assignees" ? people : [to.kind === "owner" ? ownerId : to.userId]);
}

export async function isAdminOf(ctx: Ctx, orgId: string, user: Doc<"users"> | null): Promise<boolean> {
  if (!user || user.deletedAt || user.isAgent) return false;
  return (await findOrgMembership(ctx, orgId, user.externalId))?.role === "admin";
}

/**
 * Who a workflow's steps write as: its owner, through the workflow. The role is
 * read from the membership on every step, so an owner who left or is no longer
 * an admin gives it no rights. Null then.
 */
export async function ownerAuth(ctx: Ctx, workflow: Doc<"workflows">, runId: Id<"workflowRuns">): Promise<AuthContext | null> {
  const user = await ctx.db.get(workflow.ownerId);
  if (!user || !(await isAdminOf(ctx, workflow.orgId, user))) return null;
  return {
    userId: user._id,
    orgId: workflow.orgId,
    orgRole: "admin",
    isAdmin: true,
    user,
    via: { kind: "workflow", clientId: `workflow:${workflow._id}`, clientName: workflow.name, runId },
  };
}
