import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { postComment } from "../comments";
import type { AuthContext } from "../lib/auth";
import { addDaysToDateString } from "../lib/todayPlan";
import { createNotifications } from "../notifications";
import { loadTaskForWrite } from "../tasks/access";
import { PRIORITY_LABELS } from "../tasks/model";
import { offTodayReason, putOnTodayForAuth } from "../tasks/todayWrites";
import { postTask, updateTask, type TaskPatch } from "../tasks/write";
import { cutText } from "../../lib/plain-line";
import { baselineOf, recipientsOf, taskLink } from "./subject";
import { checkConditions, fillText, outputKey, plural, type Baseline, type Checked, type Output, type Recipient, type Step, type TaskFacts } from "./model";

/**
 * The steps themselves. `planStep` reads and decides: who, what text, which way.
 * It is the same for a run and for a test, so a test shows what a run would do.
 * `performStep` then writes, always through the app's own write paths, in the
 * owner's name. What cannot be done throws a `ConvexError` a person can read:
 * the engine rolls the step back and the run stops there.
 */

/** A `tasks` title holds 500 characters; an Inbox row shows two lines. */
const TASK_TITLE_MAX = 500;
const INBOX_TEXT_MAX = 500;

export type StepScope = {
  task: Doc<"tasks">;
  facts: TaskFacts;
  outputs: readonly Output[];
  ownerId: Id<"users">;
};

type StepOf<T extends Step["type"]> = Extract<Step, { type: T }>;
type People = Doc<"users">[];

export type StepPlan = { summary: string; text?: string; checks?: Checked[] } & (
  | { type: "inbox"; to: People; text: string }
  | { type: "createTask"; title: string; assignees: People; today: People; dueDate: string | null; sameProject: boolean }
  | { type: "changeTask"; patch: TaskPatch }
  | { type: "today"; to: People }
  | { type: "comment"; text: string }
  | { type: "onlyIf" | "if"; ok: boolean; checks: Checked[] }
  | { type: "wait"; ms: number }
  | { type: "stop" }
);

const namesOf = (people: readonly Doc<"users">[]): string => people.map((p) => p.name).join(", ");

function chosen<T>(value: T | null, problem: string): T {
  if (value === null) throw new ConvexError(problem);
  return value;
}

/** The people a message or a Today list is for. Agents have neither. */
async function peopleFor(ctx: QueryCtx | MutationCtx, to: Recipient | null, { task, ownerId }: StepScope): Promise<People> {
  const recipient = chosen(to, "Nobody is chosen.");
  const people = (await recipientsOf(ctx, recipient, task, ownerId)).filter((user) => !user.isAgent);
  if (people.length > 0) return people;
  throw new ConvexError(recipient.kind === "assignees" ? `Nobody is assigned to ${task.identifier}.` : "This person is no longer in the workspace.");
}

async function changeOf(ctx: QueryCtx | MutationCtx, { change }: StepOf<"changeTask">, { task }: StepScope): Promise<{ patch: TaskPatch; summary: string }> {
  switch (change.field) {
    case "status": {
      const status = await ctx.db.get(chosen(change.statusId, "No status is chosen."));
      if (!status || status.orgId !== task.orgId || status.archivedAt) throw new ConvexError("The status this step sets no longer exists.");
      return { patch: { statusId: status._id }, summary: `Status of ${task.identifier}: ${status.name}` };
    }
    case "priority":
      return { patch: { priority: change.priority }, summary: `Priority of ${task.identifier}: ${PRIORITY_LABELS[change.priority]}` };
    case "assignee": {
      const [user] = await recipientsOf(ctx, { kind: "user", userId: chosen(change.userId, "Nobody is chosen.") }, task, task.createdBy);
      if (!user) throw new ConvexError("The person this step assigns is no longer in the workspace.");
      return { patch: { assigneeIds: [user._id] }, summary: `Assignee of ${task.identifier}: ${user.name}` };
    }
  }
}

const HOUR_MS = 3_600_000;

export async function planStep(ctx: QueryCtx | MutationCtx, step: Step, scope: StepScope): Promise<StepPlan> {
  const { task, facts, outputs } = scope;
  const fill = (text: string) => fillText(text, facts, outputs).trim();
  switch (step.type) {
    case "inbox": {
      const to = await peopleFor(ctx, step.to, scope);
      return { type: "inbox", to, text: fill(step.text), summary: `To ${namesOf(to)}` };
    }
    case "createTask": {
      const title = cutText(fill(step.title), TASK_TITLE_MAX);
      if (!title) throw new ConvexError("The title of the new task is empty.");
      const assignees = step.assignee ? await recipientsOf(ctx, step.assignee, task, scope.ownerId) : [];
      if (step.assignee && step.assignee.kind !== "assignees" && assignees.length === 0) {
        throw new ConvexError("The person the new task is for is no longer in the workspace.");
      }
      const today = step.onToday ? assignees.filter((user) => !user.isAgent) : [];
      const dueDate = step.dueInDays === null ? null : addDaysToDateString(facts.today, step.dueInDays);
      const parts = [assignees.length > 0 ? `for ${namesOf(assignees)}` : "for nobody yet", dueDate && `due ${dueDate}`, today.length > 0 && "on Today"];
      return { type: "createTask", title, assignees, today, dueDate, sameProject: step.sameProject, summary: `“${title}” ${parts.filter(Boolean).join(", ")}` };
    }
    case "changeTask":
      return { type: "changeTask", ...(await changeOf(ctx, step, scope)) };
    case "today": {
      const problem = offTodayReason(task);
      if (problem) throw new ConvexError(problem);
      const to = await peopleFor(ctx, step.to, scope);
      return { type: "today", to, summary: `${task.identifier} is on Today of ${namesOf(to)}` };
    }
    case "comment": {
      const text = fill(step.text);
      if (!text) throw new ConvexError("The comment is empty.");
      return { type: "comment", text, summary: `On ${task.identifier}` };
    }
    case "onlyIf": {
      const { ok, checks } = checkConditions(step.conditions, facts);
      return { type: "onlyIf", ok, checks, summary: ok ? "True, it goes on" : "Not true, it ends here" };
    }
    case "if": {
      const { ok, checks } = checkConditions(step.conditions, facts);
      return { type: "if", ok, checks, summary: ok ? "Took “Yes”" : "Took “Otherwise”" };
    }
    case "wait":
      return { type: "wait", ms: step.amount * (step.unit === "days" ? 24 : 1) * HOUR_MS, summary: `Waits ${plural(step.amount, step.unit.slice(0, -1))}` };
    case "stop":
      return { type: "stop", summary: "This way ends here" };
  }
}

/** Plain text as the comment editor stores it, one paragraph per line. */
const commentDoc = (text: string) => ({
  type: "doc",
  content: text.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
});

export type StepEffect = { outputs?: Output[]; baseline?: Baseline };
type Via = { auth: AuthContext; workflow: Doc<"workflows">; stepId: string; baseline: Baseline };

/** Writes what `planStep` decided. Conditions, waits and stops write nothing. */
export async function performStep(ctx: MutationCtx, plan: StepPlan, { task, facts }: StepScope, by: Via): Promise<StepEffect> {
  const { auth, workflow } = by;
  const notify = { orgId: auth.orgId, actorId: auth.userId, workflow: { id: workflow._id, name: workflow.name } };
  switch (plan.type) {
    case "inbox": {
      const previewText = cutText(plan.text, INBOX_TEXT_MAX);
      const told = await createNotifications(ctx, { ...notify, task, events: plan.to.map(({ _id }) => ({ recipientId: _id, type: "workflow", previewText })) });
      const missed = plan.to.filter(({ _id }) => !told.includes(_id));
      if (missed.length > 0) throw new ConvexError(`${namesOf(missed)} cannot open ${task.identifier}, so the message cannot reach them. Assign them first.`);
      return {};
    }
    case "createTask": {
      const { taskId } = await postTask(ctx, auth, {
        title: plan.title,
        projectId: plan.sameProject ? task.projectId : undefined,
        assigneeIds: plan.assignees.map((user) => user._id),
        dueDate: plan.dueDate ?? undefined,
        defaultCategories: ["unstarted", "backlog"],
      });
      const created = (await ctx.db.get(taskId))!;
      // `postTask` tells everybody but the one it writes as, who has not made this task.
      if (created.assigneeIds.includes(auth.userId)) {
        await createNotifications(ctx, { ...notify, task: created, events: [{ recipientId: auth.userId, type: "assigned", previewText: created.title }] });
      }
      for (const user of plan.today) await putOn(ctx, auth, created, facts.today, user);
      const values = { title: created.title, key: created.identifier, link: taskLink(created.identifier) };
      return { outputs: Object.entries(values).map(([name, value]) => ({ key: outputKey(by.stepId, name), value })) };
    }
    case "changeTask": {
      await updateTask(ctx, await loadTaskForWrite(ctx, task._id, auth), plan.patch);
      // Its own change is not one somebody made: "nothing has changed" goes on from here.
      if (plan.patch.statusId === undefined) return {};
      const { statusId, statusChangedAt } = baselineOf((await ctx.db.get(task._id))!);
      return facts.unchanged ? { baseline: { ...by.baseline, statusId, statusChangedAt } } : {};
    }
    case "today":
      for (const user of plan.to) await putOn(ctx, auth, task, facts.today, user);
      return {};
    case "comment":
      await postComment(ctx, await loadTaskForWrite(ctx, task._id, auth), { content: commentDoc(plan.text) });
      return {};
    case "onlyIf":
    case "if":
    case "wait":
    case "stop":
      return {};
  }
}

async function putOn(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, day: string, user: Doc<"users">): Promise<void> {
  const put = await putOnTodayForAuth(ctx, auth, task._id, day, user._id);
  if (!put.ok) throw new ConvexError(put.reason);
}
