import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { TableNames } from "../_generated/dataModel";
import { categoryOfStatus, PRIORITY_VALUES, TASK_CATEGORIES } from "../tasks/model";
import { connectionProblem } from "../connections";
import { membersOf } from "./subject";
import {
  appLinksIn,
  dailyTargets,
  DAYS_MAX,
  inTargets,
  conditionFits,
  isClientRecipient,
  isLasting,
  isDayCount,
  isUnreachable,
  unknownFields,
  subjectKindOf,
  SUBJECTS,
  WORKFLOWS_PER_ORG_MAX,
  type ChoiceField,
  type Conditions,
  type Definition,
  type Recipient,
  type StatusTarget,
  type Step,
  type Trigger,
} from "./model";

/**
 * What a draft still needs before it can go live. A draft saves half done; the
 * publish and the switch refuse any problem, and the test leaves out the steps
 * that have one. References are checked against the org, so a workflow never
 * names another tenant's record.
 */

/** On the trigger, on one step, or that there are no steps. */
export type Problem = { at: "trigger" | "steps" | { stepId: string }; message: string };

type Ctx = QueryCtx | MutationCtx;

const DAYS_WANTED = `Use a whole number of days between 1 and ${DAYS_MAX}`;

const TABLE_OF: Partial<Record<ChoiceField, "statuses" | "projects" | "clients" | "labels">> = {
  status: "statuses",
  project: "projects",
  client: "clients",
  label: "labels",
};

async function ownRow<T extends "statuses" | "projects" | "clients" | "labels">(ctx: Ctx, orgId: string, table: T, id: string): Promise<Doc<T> | null> {
  const known = ctx.db.normalizeId(table as TableNames, id);
  const row = known ? ((await ctx.db.get(known)) as Doc<T> | null) : null;
  return row?.orgId === orgId ? row : null;
}

const isMember = async (ctx: Ctx, orgId: string, id: string): Promise<boolean> => {
  const userId = ctx.db.normalizeId("users", id);
  return userId !== null && (await membersOf(ctx, orgId, [userId])).length > 0;
};

async function valueExists(ctx: Ctx, orgId: string, field: ChoiceField, value: string): Promise<boolean> {
  if (field === "category") return (TASK_CATEGORIES as readonly string[]).includes(value);
  if (field === "priority") return PRIORITY_VALUES.some((p) => String(p) === value);
  if (field === "assignee") return await isMember(ctx, orgId, value);
  return (await ownRow(ctx, orgId, TABLE_OF[field]!, value)) !== null;
}

async function conditionsProblem(ctx: Ctx, orgId: string, { items }: Conditions, trigger: Trigger | null, where: "trigger" | "step"): Promise<string | null> {
  if (where === "step" && items.length === 0) return "Add a condition";
  for (const item of items) {
    if (trigger && !conditionFits(subjectKindOf(trigger), item)) return `A condition does not fit ${SUBJECTS[subjectKindOf(trigger)].noun}`;
    switch (item.kind) {
      case "choice":
        if (item.values.length === 0) return "Finish the condition";
        for (const value of item.values) {
          if (!(await valueExists(ctx, orgId, item.field, value))) return "A condition uses something that no longer exists";
        }
        break;
      case "title":
        if (!item.contains.trim()) return "Finish the condition";
        break;
      case "daysLate":
      case "dueWithin":
        if (!Number.isInteger(item.days) || item.days < 0 || item.days > DAYS_MAX) return `Use a whole number of days between 0 and ${DAYS_MAX}`;
        break;
      case "request":
        if (!item.field || (item.op !== "filled" && !item.value.trim())) return "Finish the condition";
        break;
      case "unchanged":
        if (where === "trigger") return "Nothing can have changed before it starts";
        break;
      case "filled":
        break;
    }
  }
  return null;
}

async function targetsProblem(ctx: Ctx, orgId: string, targets: readonly StatusTarget[]): Promise<string | null> {
  for (const target of targets) {
    if (target.kind !== "status") continue;
    const status = await ownRow(ctx, orgId, "statuses", target.statusId);
    if (!status || status.archivedAt) return "The status it listens to no longer exists";
  }
  return null;
}

async function triggerProblem(ctx: Ctx, orgId: string, trigger: Trigger | null): Promise<string | null> {
  if (!trigger) return "Choose what starts it";
  if (trigger.type === "task.status") {
    if (trigger.to.length === 0) return "Choose a status";
    const problem = await targetsProblem(ctx, orgId, trigger.to);
    if (problem) return problem;
  }
  if (trigger.type === "task.priority" && trigger.to.length === 0) return "Choose a priority";
  if (trigger.type === "task.stays") {
    const problem = await targetsProblem(ctx, orgId, trigger.in);
    if (problem) return problem;
  }
  if (isLasting(trigger) && !isDayCount(trigger.days)) return DAYS_WANTED;
  if (trigger.type === "retainer.used" && !isWhole(trigger.percent, 1, 1000)) return "Use a whole percent between 1 and 1000";
  if (trigger.type === "time.missing" && !(trigger.hours > 0 && trigger.hours <= 24)) return "Use a number of hours up to 24";
  if (trigger.type === "clock") {
    if (!isWhole(trigger.hour, 0, 23)) return "Choose an hour";
    if (trigger.every === "week" && (trigger.weekdays.length === 0 || !trigger.weekdays.every((day) => isWhole(day, 0, 6)))) return "Choose a day";
    if (trigger.every === "month" && !isWhole(trigger.monthDay, 1, 31)) return "Choose a day of the month";
  }
  if (trigger.repeat.mode === "once" && !isLasting(trigger) && subjectKindOf(trigger) !== "task") return "This trigger starts each time";
  if (trigger.repeat.mode === "afterDays") {
    if (!isLasting(trigger)) return "This trigger cannot repeat after some days";
    if (!isDayCount(trigger.repeat.days)) return DAYS_WANTED;
  }
  return await conditionsProblem(ctx, orgId, trigger.scope, trigger, "trigger");
}

async function recipientProblem(ctx: Ctx, orgId: string, to: Recipient | null, trigger: Trigger | null): Promise<string | null> {
  if (!to) return "Choose who it is for";
  if (to.kind === "assignees" && trigger && !SUBJECTS[subjectKindOf(trigger)].people) return `Nobody is assigned to ${SUBJECTS[subjectKindOf(trigger)].noun}, choose a person`;
  return to.kind === "user" && !(await isMember(ctx, orgId, to.userId)) ? "The person it is for is no longer in the workspace" : null;
}

/** Messages and Today are for people; only a task can be given to a coworker. */
async function personProblem(ctx: Ctx, orgId: string, to: Recipient | null, trigger: Trigger | null): Promise<string | null> {
  const problem = await recipientProblem(ctx, orgId, to, trigger);
  if (problem || to?.kind !== "user") return problem;
  return (await ctx.db.get(to.userId))?.isAgent ? "A coworker cannot get this, choose a person" : null;
}

function textProblem(text: string, missing: string, definition: Definition, step: Step): string | null {
  if (!text.trim()) return missing;
  const [unknown] = unknownFields(text, definition, step);
  return unknown === undefined ? null : `The field “${unknown}” has no value here`;
}

const NEEDS_TASK: ReadonlySet<Step["type"]> = new Set(["changeTask", "today", "comment"]);
const isWhole = (n: number, min: number, max: number): boolean => Number.isInteger(n) && n >= min && n <= max;

/** What one step still needs, or null. */
export async function stepProblem(ctx: Ctx, orgId: string, definition: Definition, step: Step): Promise<string | null> {
  const { trigger, steps } = definition;
  const about = trigger && SUBJECTS[subjectKindOf(trigger)];
  if (about && trigger && subjectKindOf(trigger) !== "task" && NEEDS_TASK.has(step.type)) return `This step needs a task, and this workflow is about ${about.noun}`;
  if (isUnreachable(steps, step)) return "Nothing gets here, every way stops before it";
  switch (step.type) {
    case "inbox":
      return (await personProblem(ctx, orgId, step.to, trigger)) ?? textProblem(step.text, "Write the message", definition, step);
    case "createTask":
      if (step.dueInDays !== null && (!Number.isInteger(step.dueInDays) || step.dueInDays < 0 || step.dueInDays > DAYS_MAX)) {
        return `Use a whole number of days between 0 and ${DAYS_MAX}`;
      }
      if (step.onToday && !step.assignee) return "Choose whose Today it goes on";
      return textProblem(step.title, "Give the task a title", definition, step) ?? (step.assignee ? await recipientProblem(ctx, orgId, step.assignee, trigger) : null);
    case "changeTask": {
      const { change } = step;
      if (change.field === "status") {
        const status = change.statusId && (await ownRow(ctx, orgId, "statuses", change.statusId));
        return !status || status.archivedAt ? "Choose a status" : null;
      }
      return change.field === "assignee" && !(change.userId && (await isMember(ctx, orgId, change.userId))) ? "Choose a person" : null;
    }
    case "today":
      return await personProblem(ctx, orgId, step.to, trigger);
    case "comment":
      return textProblem(step.text, "Write the comment", definition, step);
    case "email": {
      if (!step.to) return "Choose who it is for";
      const toClient = isClientRecipient(step.to);
      if (toClient && about && !about.hasClient) return `There is no client: this workflow is about ${about.noun}`;
      if (toClient && [step.subject, step.text].some((text) => appLinksIn(text).length > 0)) return "A client cannot open a link to a task";
      return (
        (toClient ? null : await personProblem(ctx, orgId, step.to as Recipient, trigger)) ??
        textProblem(step.subject, "Write the subject", definition, step) ??
        textProblem(step.text, "Write the email", definition, step)
      );
    }
    case "slack":
      if (step.to?.kind !== "channel") {
        const problem = await personProblem(ctx, orgId, step.to, trigger);
        if (problem) return problem;
      }
      return textProblem(step.text, "Write the message", definition, step);
    case "onlyIf":
    case "if":
      return await conditionsProblem(ctx, orgId, step.conditions, trigger, "step");
    case "wait": {
      const max = step.unit === "days" ? DAYS_MAX : DAYS_MAX * 24;
      return Number.isInteger(step.amount) && step.amount >= 1 && step.amount <= max ? null : `Use a whole number of ${step.unit} between 1 and ${max}`;
    }
    case "stop":
      return null;
  }
}

/** What a draft still needs; a test does not ask for the connection, it sends nothing. */
export async function problemsOf(ctx: Ctx, orgId: string, definition: Definition): Promise<Problem[]> {
  const { trigger, steps } = definition;
  const problems: Problem[] = [];
  const problem = await triggerProblem(ctx, orgId, trigger);
  if (problem) problems.push({ at: "trigger", message: problem });
  if (steps.length === 0) problems.push({ at: "steps", message: "Add a step" });
  for (const step of steps) {
    const message = (await stepProblem(ctx, orgId, definition, step)) ?? (step.type === "slack" || step.type === "email" ? await connectionProblem(ctx, orgId, step.type) : null);
    if (message) problems.push({ at: { stepId: step.id }, message });
  }
  return problems;
}

const emailsClient = ({ steps }: Definition): boolean => steps.some((step) => step.type === "email" && step.to !== null && isClientRecipient(step.to));

/** Whether one event can start both. Their conditions may still keep them apart. */
async function canStartTogether(ctx: Ctx, orgId: string, a: Trigger, b: Trigger): Promise<boolean> {
  if (a.type === "task.priority" && b.type === "task.priority") return a.to.some((priority) => b.to.includes(priority));
  const [x, y] = [a, b].map((trigger) => (trigger.type === "task.status" ? trigger.to : trigger.type === "task.stays" || trigger.type === "task.late" ? dailyTargets(trigger) : null));
  if (a.type !== b.type) return false;
  if (!x || !y) return true;
  const statuses = await ctx.db
    .query("statuses")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .collect();
  return statuses.some((status) => [x, y].every((targets) => inTargets(targets, status._id, categoryOfStatus(status))));
}

/** The live workflows that would write to the client about the same event (M5). */
export async function sameClientEmails(ctx: Ctx, workflow: Doc<"workflows">): Promise<string[]> {
  const { trigger } = workflow.draft;
  if (!trigger || !emailsClient(workflow.draft)) return [];
  const others = await ctx.db
    .query("workflows")
    .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", workflow.orgId).eq("enabled", true).eq("triggerType", trigger.type))
    .take(WORKFLOWS_PER_ORG_MAX);
  const names: string[] = [];
  for (const other of others) {
    if (other._id === workflow._id || !other.liveVersionId) continue;
    const live = (await ctx.db.get(other.liveVersionId))?.definition;
    if (live?.trigger && emailsClient(live) && (await canStartTogether(ctx, workflow.orgId, trigger, live.trigger))) names.push(other.name);
  }
  return names;
}
