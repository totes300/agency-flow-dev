import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { stepProblem } from "./check";
import { getDateInTimezone } from "../lib/timer";
import { categoryOfStatus } from "../tasks/model";
import { formatShortDate } from "../../lib/format";
import { holds, lastWeekday } from "./daily";
import {
  checkConditions,
  dailyTargets,
  firstStep,
  inTargets,
  isDaily,
  outputKey,
  plural,
  STEP_OUTPUTS,
  stepAfter,
  stepOfBranch,
  type Checked,
  type Output,
  type Step,
  subjectKindOf,
  type DailyTrigger,
  type SubjectRef,
  type Trigger,
} from "./model";
import { planStep, type StepPlan, type StepScope } from "./steps";
import { aboutTask, loadSubject, orgDay, type Day, type Subject } from "./subject";

/**
 * A test of a draft on a real task: what each step would do, in the order a run
 * would do it. It runs in a query, so it cannot write or send anything. A wait
 * goes straight on, and a step that is not finished is passed over and says so.
 */

export type TestedStep = {
  stepId: string;
  status: "ok" | "waiting" | "ended" | "failed" | "skipped" | "unfinished";
  summary: string;
  /** Of an email. */
  subject?: string;
  text?: string;
  checks?: Checked[];
  /** Fields that were empty and left a hole in its text. */
  empty?: string[];
};

/** `start` is null while there is no trigger. */
export type TestResult = { start: { ok: boolean; checks: Checked[] } | null; steps: TestedStep[] };

export async function testRun(ctx: QueryCtx, workflow: Doc<"workflows">, recordId: string | null, now: number): Promise<TestResult> {
  const { orgId, draft: definition, ownerId } = workflow;
  const { trigger } = definition;
  const day = await orgDay(ctx, orgId, now);
  const ref = await refOf(ctx, workflow, recordId, day);
  const loaded = ref ? await loadSubject(ctx, orgId, ref, day) : "Choose what to test it on.";
  if (typeof loaded === "string") throw new ConvexError(loaded);
  const subject = asIfRunning(loaded);
  return { start: trigger && startOf(trigger, subject, day), steps: await stepsOf(ctx, { orgId, definition, subject, ownerId, now, timezone: day.timezone }, day) };
}

function nowText(trigger: DailyTrigger, { task, facts: { texts, daysLate } }: Subject, { timezone }: Day): string {
  switch (trigger.type) {
    case "task.stays":
      return `It is in ${texts.status} since ${formatShortDate(getDateInTimezone(task!.statusChangedAt ?? task!.createdAt, timezone))}`;
    case "task.late":
    case "invoice.late":
      return daysLate === 0 ? "It is not late" : `It is ${plural(daysLate, "day")} late`;
    case "retainer.used":
      return texts.percent ? `${texts.percent} is used` : "It has no included hours";
    case "time.missing":
      return `${texts.tracked} tracked on ${texts.day}`;
  }
}

const asIfRunning = (subject: Subject): Subject => ({ ...subject, facts: { ...subject.facts, unchanged: true } });

/** What the draft would run for: the record somebody chose, the last request, or now. */
async function refOf(ctx: QueryCtx, { _id, draft: { trigger } }: Doc<"workflows">, recordId: string | null, { now, today }: Day): Promise<SubjectRef | null> {
  const kind = trigger ? subjectKindOf(trigger) : "task";
  if (kind === "moment") return { kind, id: "test", day: today };
  if (kind === "request") {
    const hook = await ctx.db
      .query("workflowHooks")
      .withIndex("by_workflowId", (q) => q.eq("workflowId", _id))
      .unique();
    return { kind, id: "test", data: hook?.sample ?? [] };
  }
  const known = <T extends "tasks" | "invoices" | "projects" | "clients" | "users">(table: T) => (recordId ? ctx.db.normalizeId(table, recordId) : null);
  switch (kind) {
    case "task": {
      const id = known("tasks");
      return id && { kind, id };
    }
    case "invoice": {
      const id = known("invoices");
      return id && { kind, id, unpaid: false };
    }
    case "project": {
      const id = known("projects");
      return id && { kind, id, day: today };
    }
    case "client": {
      const id = known("clients");
      return id && { kind, id, at: now };
    }
    case "member": {
      const id = known("users");
      return id && { kind, id, day: lastWeekday(today) };
    }
  }
}

/** What the test takes as given: the change that would start it. Said where the task is not there now. */
function asIfText(trigger: Trigger, { task, facts: { texts } }: Subject): string | null {
  if (!task) return trigger.type === "invoice.paid" ? "Taken as if it were paid" : null;
  if (trigger.type === "task.status" && !inTargets(trigger.to, task.statusId, task.statusCategory)) return `It is in ${texts.status} now, taken as if it had just moved`;
  if (trigger.type === "task.priority" && !trigger.to.includes(task.priority)) return `Its priority is ${texts.priority} now, taken as if it had just changed`;
  return null;
}

/** Whether the subject fits the trigger now. */
function startOf(trigger: Trigger, subject: Subject, day: Day): { ok: boolean; checks: Checked[] } {
  const { task, facts } = subject;
  const checks: Checked[] = [];
  if (task?.parentTaskId) checks.push({ ok: trigger.subtasks, text: "It is a sub-task" });
  const asIf = asIfText(trigger, subject);
  if (asIf) checks.push({ ok: true, text: asIf });
  if (isDaily(trigger)) {
    const isWatched = (trigger.type !== "task.stays" && trigger.type !== "task.late") || (task !== null && inTargets(dailyTargets(trigger), task.statusId, task.statusCategory));
    checks.push({ ok: isWatched && holds(trigger, subject, day) !== null, text: nowText(trigger, subject, day) });
  }
  const scope = checkConditions(trigger.scope, facts);
  return { ok: scope.ok && checks.every((check) => check.ok), checks: [...checks, ...scope.checks] };
}

/** The task as a step would leave it, for the steps after it. */
async function afterPlan(ctx: QueryCtx, task: Doc<"tasks"> | null, plan: StepPlan): Promise<Doc<"tasks"> | null> {
  if (!task) return null;
  if (plan.type === "today") return { ...task, assigneeIds: [...new Set([...task.assigneeIds, ...plan.to.map(({ _id }) => _id)])] };
  if (plan.type !== "changeTask") return task;
  const { statusId, priority, assigneeIds } = plan.patch;
  const status = statusId && (await ctx.db.get(statusId));
  return {
    ...task,
    ...(status ? { statusId: status._id, statusCategory: categoryOfStatus(status) } : {}),
    priority: priority ?? task.priority,
    assigneeIds: assigneeIds ? [...assigneeIds] : task.assigneeIds,
  };
}

async function stepsOf(ctx: QueryCtx, start: Omit<StepScope, "outputs">, day: Day): Promise<TestedStep[]> {
  const { steps } = start.definition;
  let on = start;
  const outputs: Output[] = [];
  const tested: TestedStep[] = [];

  let step: Step | null = firstStep(steps);
  while (step) {
    const { id: stepId } = step;
    const problem = await stepProblem(ctx, on.orgId, on.definition, step);
    if (problem) {
      tested.push({ stepId, status: "unfinished", summary: problem });
      step = stepAfter(steps, step);
      continue;
    }
    let plan;
    try {
      plan = await planStep(ctx, step, { ...on, outputs });
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      tested.push({ stepId, status: "failed", summary: String(error.data) });
      return tested;
    }
    const ends = plan.type === "onlyIf" && !plan.ok;
    tested.push({ stepId, status: plan.type === "skip" ? "skipped" : plan.type === "wait" ? "waiting" : ends ? "ended" : "ok", summary: plan.type === "send" && plan.ask ? `${plan.summary}, after an OK` : plan.summary, subject: plan.subject, text: plan.text, checks: plan.checks, empty: plan.empty });
    if (ends || plan.type === "stop") return tested;
    // The new task does not exist: its title is known, its number is not.
    for (const [name, label] of Object.entries(STEP_OUTPUTS[step.type] ?? {})) {
      outputs.push({ key: outputKey(stepId, name), value: plan.type === "createTask" && name === "title" ? plan.title : `[${label}]` });
    }
    const task = await afterPlan(ctx, on.subject.task, plan);
    if (task && task !== on.subject.task) {
      const about = await aboutTask(ctx, task);
      on = { ...on, subject: { ...on.subject, ...about, facts: { ...on.subject.facts, ...(await about.facts(day)) } } };
    }
    step = plan.type === "if" ? stepOfBranch(steps, step, plan.ok ? "yes" : "no") : stepAfter(steps, step);
  }
  return tested;
}
