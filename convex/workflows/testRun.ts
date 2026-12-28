import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { stepProblem } from "./check";
import { findStep, firstStep, outputKey, STEP_OUTPUTS, stepAfter, stepOfBranch, type Checked, type Output, type Step } from "./model";
import { planStep } from "./steps";
import { baselineOf, orgToday, taskFacts } from "./subject";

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

export async function testRun(ctx: QueryCtx, workflow: Doc<"workflows">, taskId: Id<"tasks">, now: number): Promise<TestedStep[]> {
  const task = await ctx.db.get(taskId);
  if (!task || task.orgId !== workflow.orgId) throw new ConvexError("Task not found");
  const { steps } = workflow.draft;
  const facts = await taskFacts(ctx, task, await orgToday(ctx, task.orgId, now), baselineOf(task));
  const outputs: Output[] = [];
  const tested: TestedStep[] = [];

  let step: Step | null = firstStep(steps);
  while (step) {
    const { id: stepId } = step;
    const problem = await stepProblem(ctx, task.orgId, steps, step);
    if (problem) {
      tested.push({ stepId, status: "unfinished", summary: problem });
      step = stepAfter(steps, step);
      continue;
    }
    let plan;
    try {
      plan = await planStep(ctx, step, { task, facts, outputs, ownerId: workflow.ownerId });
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
    step = plan.type === "if" ? stepOfBranch(steps, findStep(steps, stepId)!, plan.ok ? "yes" : "no") : stepAfter(steps, step);
  }
  return tested;
}
