import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { stepProblem } from "./check";
import { getDateInTimezone } from "../lib/timer";
import { holds } from "./daily";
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
  type TaskFacts,
  type Trigger,
} from "./model";
import { planStep, type StepScope } from "./steps";
import { baselineOf, orgTimezone, orgToday, taskFacts } from "./subject";

/**
 * A test of a draft on a real task: what each step would do, in the order a run
 * would do it. It runs in a query, so it cannot write or send anything. A wait
 * goes straight on, and a step that is not finished is passed over and says so.
 */

export type TestedStep = {
  stepId: string;
  status: "ok" | "waiting" | "ended" | "failed" | "unfinished";
  summary: string;
  text?: string;
  checks?: Checked[];
};

/** `start` is null while there is no trigger. */
export type TestResult = { start: { ok: boolean; checks: Checked[] } | null; steps: TestedStep[] };

export async function testRun(ctx: QueryCtx, workflow: Doc<"workflows">, taskId: Id<"tasks">, now: number): Promise<TestResult> {
  const task = await ctx.db.get(taskId);
  if (!task || task.orgId !== workflow.orgId) throw new ConvexError("Task not found");
  const { trigger, steps } = workflow.draft;
  const facts = await taskFacts(ctx, task, await orgToday(ctx, task.orgId, now), baselineOf(task));
  const start = trigger && startOf(trigger, task, facts, await orgTimezone(ctx, task.orgId));
  return { start, steps: await stepsOf(ctx, steps, { task, facts, ownerId: workflow.ownerId }) };
}

/** Whether the task fits the trigger now. That it is moved or created is what a test takes as given. */
function startOf(trigger: Trigger, task: Doc<"tasks">, facts: TaskFacts, timezone: string): { ok: boolean; checks: Checked[] } {
  const checks: Checked[] = [];
  if (task.archivedAt) checks.push({ ok: false, text: "It is archived" });
  if (task.parentTaskId) checks.push({ ok: trigger.subtasks, text: "It is a sub-task" });
  if (isDaily(trigger)) {
    const statusChangedAt = task.statusChangedAt ?? task.createdAt;
    const ok = inTargets(dailyTargets(trigger), task.statusId, task.statusCategory) && holds(trigger, task, statusChangedAt, facts.today, timezone) !== null;
    const late = facts.daysLate === 0 ? "It is not late" : `It is ${plural(facts.daysLate, "day")} late`;
    checks.push({ ok, text: trigger.type === "task.late" ? late : `It is in ${facts.status.name} since ${getDateInTimezone(statusChangedAt, timezone)}` });
  }
  const scope = checkConditions(trigger.scope, facts);
  return { ok: scope.ok && checks.every((check) => check.ok), checks: [...checks, ...scope.checks] };
}

async function stepsOf(ctx: QueryCtx, steps: readonly Step[], on: Omit<StepScope, "outputs">): Promise<TestedStep[]> {
  const outputs: Output[] = [];
  const tested: TestedStep[] = [];

  let step: Step | null = firstStep(steps);
  while (step) {
    const { id: stepId } = step;
    const problem = await stepProblem(ctx, on.task.orgId, steps, step);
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
    tested.push({ stepId, status: plan.type === "wait" ? "waiting" : ends ? "ended" : "ok", summary: plan.summary, text: plan.text, checks: plan.checks });
    if (ends || plan.type === "stop") return tested;
    // The new task does not exist: its title is known, its number is not.
    for (const name of STEP_OUTPUTS[step.type] ?? []) {
      outputs.push({ key: outputKey(stepId, name), value: plan.type === "createTask" && name === "title" ? plan.title : `[new task ${name}]` });
    }
    step = plan.type === "if" ? stepOfBranch(steps, step, plan.ok ? "yes" : "no") : stepAfter(steps, step);
  }
  return tested;
}
