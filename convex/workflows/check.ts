import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { TableNames } from "../_generated/dataModel";
import { PRIORITY_VALUES, TASK_CATEGORIES } from "../tasks/model";
import { membersOf } from "./subject";
import {
  DAYS_MAX,
  isDaily,
  isDayCount,
  isUnreachable,
  unknownFields,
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

async function conditionsProblem(ctx: Ctx, orgId: string, { items }: Conditions, where: "trigger" | "step"): Promise<string | null> {
  if (where === "step" && items.length === 0) return "Add a condition";
  for (const item of items) {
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
  if (isDaily(trigger) && !isDayCount(trigger.days)) return DAYS_WANTED;
  if (trigger.repeat.mode === "afterDays") {
    if (!isDaily(trigger)) return "This trigger cannot repeat after some days";
    if (!isDayCount(trigger.repeat.days)) return DAYS_WANTED;
  }
  return await conditionsProblem(ctx, orgId, trigger.scope, "trigger");
}

async function recipientProblem(ctx: Ctx, orgId: string, to: Recipient | null): Promise<string | null> {
  if (!to) return "Choose who it is for";
  return to.kind === "user" && !(await isMember(ctx, orgId, to.userId)) ? "The person it is for is no longer in the workspace" : null;
}

function textProblem(text: string, missing: string, steps: readonly Step[], step: Step): string | null {
  if (!text.trim()) return missing;
  const [unknown] = unknownFields(text, steps, step);
  return unknown === undefined ? null : `The field “${unknown}” has no value here`;
}

/** What one step still needs, or null. */
export async function stepProblem(ctx: Ctx, orgId: string, steps: readonly Step[], step: Step): Promise<string | null> {
  if (isUnreachable(steps, step)) return "Nothing gets here, every way stops before it";
  switch (step.type) {
    case "inbox":
      return (await recipientProblem(ctx, orgId, step.to)) ?? textProblem(step.text, "Write the message", steps, step);
    case "createTask":
      if (step.dueInDays !== null && (!Number.isInteger(step.dueInDays) || step.dueInDays < 0 || step.dueInDays > DAYS_MAX)) {
        return `Use a whole number of days between 0 and ${DAYS_MAX}`;
      }
      if (step.onToday && !step.assignee) return "Choose whose Today it goes on";
      return textProblem(step.title, "Give the task a title", steps, step) ?? (step.assignee ? await recipientProblem(ctx, orgId, step.assignee) : null);
    case "changeTask": {
      const { change } = step;
      if (change.field === "status") {
        const status = change.statusId && (await ownRow(ctx, orgId, "statuses", change.statusId));
        return !status || status.archivedAt ? "Choose a status" : null;
      }
      return change.field === "assignee" && !(change.userId && (await isMember(ctx, orgId, change.userId))) ? "Choose a person" : null;
    }
    case "today":
      return await recipientProblem(ctx, orgId, step.to);
    case "comment":
      return textProblem(step.text, "Write the comment", steps, step);
    case "onlyIf":
    case "if":
      return await conditionsProblem(ctx, orgId, step.conditions, "step");
    case "wait": {
      const max = step.unit === "days" ? DAYS_MAX : DAYS_MAX * 24;
      return Number.isInteger(step.amount) && step.amount >= 1 && step.amount <= max ? null : `Use a whole number of ${step.unit} between 1 and ${max}`;
    }
    case "stop":
      return null;
  }
}

export async function problemsOf(ctx: Ctx, orgId: string, { trigger, steps }: Definition): Promise<Problem[]> {
  const problems: Problem[] = [];
  const problem = await triggerProblem(ctx, orgId, trigger);
  if (problem) problems.push({ at: "trigger", message: problem });
  if (steps.length === 0) problems.push({ at: "steps", message: "Add a step" });
  for (const step of steps) {
    const message = await stepProblem(ctx, orgId, steps, step);
    if (message) problems.push({ at: { stepId: step.id }, message });
  }
  return problems;
}
