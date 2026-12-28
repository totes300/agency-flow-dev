import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { findOrgMembership, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, isTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { isClosedCategory } from "../tasks/model";
import { appOrigin } from "../webhooks";
import { daysBetween, type Baseline, type Recipient, type TaskFacts } from "./model";

/** What a workflow reads: the task with its names, the org's day, and the people a step is for. */

type Ctx = QueryCtx | MutationCtx;

export async function orgTimezone(ctx: Ctx, orgId: string): Promise<string> {
  const timezone = (await getOrgSettings(ctx, orgId))?.timezone;
  return timezone && isTimezone(timezone) ? timezone : ORG_TIMEZONE_FALLBACK;
}

/** The org's calendar day at a moment, and the timezone it was read in. */
export type Day = { today: string; timezone: string };

export async function orgDay(ctx: Ctx, orgId: string, now: number): Promise<Day> {
  const timezone = await orgTimezone(ctx, orgId);
  return { today: getDateInTimezone(now, timezone), timezone };
}

export const taskLink = (identifier: string): string => `${appOrigin() ?? ""}/tasks/${encodeURIComponent(identifier)}`;

export const baselineOf = (task: Doc<"tasks">): Baseline => ({
  statusId: task.statusId,
  statusChangedAt: task.statusChangedAt,
  dueDate: task.dueDate,
});

/** Nobody moved the task or its due date since. */
export const isUnchanged = (task: Doc<"tasks">, before: Baseline): boolean =>
  task.statusId === before.statusId &&
  // A task from before the field may get it while the run waits; nobody moved it then.
  (before.statusChangedAt === undefined || task.statusChangedAt === before.statusChangedAt) &&
  task.dueDate === before.dueDate;

/** The task's facts; `baseline` only inside a run. Joined rows of another org count as missing. */
export async function taskFacts(ctx: Ctx, task: Doc<"tasks">, { today, timezone }: Day, baseline?: Baseline): Promise<TaskFacts> {
  const { orgId } = task;
  const own = <T extends { orgId: string }>(row: T | null): T | null => (row && row.orgId === orgId ? row : null);
  const status = own(await ctx.db.get(task.statusId));
  const project = task.projectId ? own(await ctx.db.get(task.projectId)) : null;
  const client = task.clientId ? own(await ctx.db.get(task.clientId)) : null;
  const labels = (await Promise.all(task.labelIds.map((id) => ctx.db.get(id)))).flatMap((label) => own(label) ?? []);
  const isLate = task.dueDate !== undefined && !isClosedCategory(task.statusCategory);
  return {
    title: task.title,
    key: task.identifier,
    link: taskLink(task.identifier),
    status: { id: task.statusId, name: status?.name ?? "" },
    category: task.statusCategory,
    priority: task.priority,
    project: project && { id: project._id, name: project.name },
    client: client && { id: client._id, name: client.name },
    contact: client ? ((await mainContact(ctx, client))?.name ?? null) : null,
    assignees: (await membersOf(ctx, orgId, task.assigneeIds)).map((user) => ({ id: user._id, name: user.name })),
    labels: labels.map((label) => ({ id: label._id, name: label.name })),
    dueDate: task.dueDate ?? null,
    daysLate: isLate ? Math.max(0, daysBetween(task.dueDate!, today)) : 0,
    daysInStatus: Math.max(0, daysBetween(getDateInTimezone(task.statusChangedAt ?? task.createdAt, timezone), today)),
    today,
    unchanged: baseline ? isUnchanged(task, baseline) : null,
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

export async function recipientsOf(ctx: Ctx, to: Recipient, task: Doc<"tasks">, ownerId: Id<"users">): Promise<Doc<"users">[]> {
  const ids = to.kind === "assignees" ? task.assigneeIds : [to.kind === "owner" ? ownerId : to.userId];
  return await membersOf(ctx, task.orgId, ids);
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
