import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { postComment } from "../comments";
import type { AuthContext } from "../lib/auth";
import { addLocalDays } from "../lib/timer";
import { addDaysToDateString } from "../lib/todayPlan";
import { createNotifications } from "../notifications";
import { loadTaskForWrite, userCanReadTask } from "../tasks/access";
import { PRIORITY_LABELS } from "../tasks/model";
import { offTodayReason, putOnTodayForAuth } from "../tasks/todayWrites";
import { postTask, updateTask, type TaskPatch } from "../tasks/write";
import { formatShortDate } from "../../lib/format";
import { cutText, LINK } from "../../lib/plain-line";
import { post } from "./messages";
import { isAdminOf, mainContact, membersOf, noteAbout, recipientsOf, taskLink, taskStamp, type Subject } from "./subject";
import { checkConditions, emptyFields, fieldLabel, fillText, isClientRecipient, isEmailAddress, messageTo, outputKey, plural, SUBJECT_MAX, type Checked, type Definition, type EmailRecipient, type MessageContent, type Output, type Recipient, type Step } from "./model";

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
  orgId: string;
  /** Of the version it runs in. */
  definition: Definition;
  subject: Subject;
  outputs: readonly Output[];
  ownerId: Id<"users">;
  now: number;
  timezone: string;
};

type StepOf<T extends Step["type"]> = Extract<Step, { type: T }>;
type People = Doc<"users">[];

export type StepPlan = { summary: string; subject?: string; text?: string; checks?: Checked[]; /** Fields that left a hole in its text. */ empty?: string[] } & (
  | { type: "inbox"; to: People; text: string }
  | { type: "createTask"; title: string; assignees: People; today: People; dueDate: string | null; projectId: Id<"projects"> | undefined }
  | { type: "changeTask"; patch: TaskPatch }
  | { type: "today"; to: People }
  | { type: "comment"; text: string }
  | { type: "send"; contents: MessageContent[]; ask: boolean; clientId?: Id<"clients"> }
  /** It writes to nobody, and the run goes on. */
  | { type: "skip" }
  | { type: "onlyIf" | "if"; ok: boolean; checks: Checked[] }
  | { type: "wait"; wakeAt: number }
  | { type: "stop" }
);

const namesOf = (people: readonly Doc<"users">[]): string => people.map((p) => p.name).join(", ");

function chosen<T>(value: T | null, problem: string): T {
  if (value === null) throw new ConvexError(problem);
  return value;
}

/** The check before going live leaves no step without the task it needs. */
function taskOf({ task }: Subject): Doc<"tasks"> {
  if (!task) throw new ConvexError("This step needs a task.");
  return task;
}

/** In a test the assignee may be one the step before would have added. */
const canOpen = async (ctx: QueryCtx | MutationCtx, task: Doc<"tasks">, user: Doc<"users">): Promise<boolean> =>
  task.assigneeIds.includes(user._id) || (await userCanReadTask(ctx, task, { userId: user._id, isAdmin: await isAdminOf(ctx, task.orgId, user) }));

/** The people a message or a Today list is for. Agents have neither. */
async function peopleFor(ctx: QueryCtx | MutationCtx, to: Recipient | null, { orgId, subject, ownerId }: StepScope): Promise<People> {
  const recipient = chosen(to, "Nobody is chosen.");
  const people = (await recipientsOf(ctx, orgId, recipient, subject.people, ownerId)).filter((user) => !user.isAgent);
  if (people.length > 0) return people;
  throw new ConvexError(recipient.kind === "assignees" ? `Nobody is assigned to ${subject.record.key}.` : "This person is no longer in the workspace.");
}

async function changeOf(ctx: QueryCtx | MutationCtx, { change }: StepOf<"changeTask">, task: Doc<"tasks">): Promise<{ patch: TaskPatch; summary: string }> {
  switch (change.field) {
    case "status": {
      const status = await ctx.db.get(chosen(change.statusId, "No status is chosen."));
      if (!status || status.orgId !== task.orgId || status.archivedAt) throw new ConvexError("The status this step sets no longer exists.");
      return { patch: { statusId: status._id }, summary: `Status of ${task.identifier}: ${status.name}` };
    }
    case "priority":
      return { patch: { priority: change.priority }, summary: `Priority of ${task.identifier}: ${PRIORITY_LABELS[change.priority]}` };
    case "assignee": {
      const [user] = await membersOf(ctx, task.orgId, [chosen(change.userId, "Nobody is chosen.")]);
      if (!user) throw new ConvexError("The person this step assigns is no longer in the workspace.");
      return { patch: { assigneeIds: [user._id] }, summary: `Assignee of ${task.identifier}: ${user.name}` };
    }
  }
}

type Address = { name: string; email: string };

function addressesOf(people: People): Address[] {
  return people.map(({ name, email }) => {
    if (!email) throw new ConvexError(`${name} has no email address.`);
    return { name, email };
  });
}

async function clientAddress(ctx: QueryCtx | MutationCtx, client: Doc<"clients">, kind: Extract<EmailRecipient, { kind: `client${string}` }>["kind"]): Promise<Address> {
  const contact = kind === "clientContact" ? await mainContact(ctx, client) : null;
  const email = (kind === "clientContact" ? contact?.email : client.billingEmail)?.trim() ?? "";
  if (!isEmailAddress(email)) throw new ConvexError(`${client.name} has no ${kind === "clientContact" ? "contact with an email address" : "billing email address"}. Add one on the client's page.`);
  return { name: contact?.name ?? client.name, email };
}

export const oneLine = (text: string): string => cutText(text.replace(/\s+/g, " ").trim(), SUBJECT_MAX);

async function planEmail(ctx: QueryCtx | MutationCtx, step: StepOf<"email">, scope: StepScope): Promise<StepPlan> {
  const { definition, subject: { record, client, facts }, outputs } = scope;
  const recipient = chosen(step.to, "Nobody is chosen.");
  const subject = oneLine(fillText(step.subject, facts, outputs));
  const text = fillText(step.text, facts, outputs).trim();
  if (!subject || !text) throw new ConvexError(`The ${subject ? "text" : "subject"} of the email is empty.`);
  const empty = [...new Set([...emptyFields(step.subject, facts, outputs), ...emptyFields(step.text, facts, outputs)])];
  const plan = (to: Address[]) => ({ type: "send" as const, subject, text, contents: to.map((address) => ({ kind: "email" as const, to: address, subject, text })), summary: `To ${to.map(({ name, email }) => `${name} (${email})`).join(", ")}` });
  if (!isClientRecipient(recipient)) return { ...plan(addressesOf(await peopleFor(ctx, recipient, scope))), empty, ask: false };

  if (!client) throw new ConvexError(`${record.key || record.title} has no client.`);
  if (client.noAutomaticEmail) return { type: "skip", summary: `${client.name} gets no automatic email` };
  // Nobody outside the team reads a text with a hole in it.
  if (empty.length > 0) throw new ConvexError(`The email would have an empty place: ${empty.map((key) => fieldLabel(key, definition) ?? key).join(", ")}. Add words for when it is empty.`);
  return { ...plan([await clientAddress(ctx, client, recipient.kind)]), ask: step.ask, clientId: client._id };
}

async function planSlack(ctx: QueryCtx | MutationCtx, step: StepOf<"slack">, scope: StepScope): Promise<StepPlan> {
  const { subject: { facts }, outputs } = scope;
  const to = chosen(step.to, "Nobody is chosen.");
  const text = fillText(step.text, facts, outputs).trim();
  if (!text) throw new ConvexError("The message is empty.");
  const targets = to.kind === "channel" ? [to] : addressesOf(await peopleFor(ctx, to, scope)).map((address) => ({ kind: "member" as const, ...address }));
  const contents = targets.map((target) => ({ kind: "slack" as const, to: target, text }));
  return { type: "send", contents, ask: false, text, empty: emptyFields(step.text, facts, outputs), summary: `To ${contents.map(messageTo).join(", ")}` };
}

const HOUR_MS = 3_600_000;

export async function planStep(ctx: QueryCtx | MutationCtx, step: Step, scope: StepScope): Promise<StepPlan> {
  const { orgId, subject, outputs } = scope;
  const { facts } = subject;
  const fill = (text: string) => fillText(text, facts, outputs).trim();
  switch (step.type) {
    case "inbox": {
      const to = await peopleFor(ctx, step.to, scope);
      const text = fill(step.text);
      if (!text) throw new ConvexError("The message is empty.");
      const blind = [];
      if (subject.task) for (const user of to) if (!(await canOpen(ctx, subject.task, user))) blind.push(user);
      if (blind.length > 0) throw new ConvexError(`${namesOf(blind)} cannot open ${subject.record.key}, so the message cannot reach them. Assign them first.`);
      return { type: "inbox", to, text, empty: emptyFields(step.text, facts, outputs), summary: `To ${namesOf(to)}` };
    }
    case "createTask": {
      const title = cutText(fill(step.title), TASK_TITLE_MAX);
      if (!title) throw new ConvexError("The title of the new task is empty.");
      const assignees = step.assignee ? await recipientsOf(ctx, orgId, step.assignee, subject.people, scope.ownerId) : [];
      if (step.assignee && step.assignee.kind !== "assignees" && assignees.length === 0) {
        throw new ConvexError("The person the new task is for is no longer in the workspace.");
      }
      const today = step.onToday ? assignees.filter((user) => !user.isAgent) : [];
      const dueDate = step.dueInDays === null ? null : addDaysToDateString(facts.today, step.dueInDays);
      const parts = [assignees.length > 0 ? `for ${namesOf(assignees)}` : "for nobody yet", dueDate && `due ${formatShortDate(dueDate)}`, today.length > 0 && "on Today"];
      return { type: "createTask", empty: emptyFields(step.title, facts, outputs), title, assignees, today, dueDate, projectId: step.sameProject ? subject.projectId : undefined, summary: `“${title}” ${parts.filter(Boolean).join(", ")}` };
    }
    case "changeTask":
      return { type: "changeTask", ...(await changeOf(ctx, step, taskOf(subject))) };
    case "today": {
      const task = taskOf(subject);
      const problem = offTodayReason(task);
      if (problem) throw new ConvexError(problem);
      const to = await peopleFor(ctx, step.to, scope);
      return { type: "today", to, summary: `${task.identifier} is on Today of ${namesOf(to)}` };
    }
    case "comment": {
      const text = fill(step.text);
      if (!text) throw new ConvexError("The comment is empty.");
      return { type: "comment", text, empty: emptyFields(step.text, facts, outputs), summary: `On ${taskOf(subject).identifier}` };
    }
    case "email":
      return await planEmail(ctx, step, scope);
    case "slack":
      return await planSlack(ctx, step, scope);
    case "onlyIf": {
      const { ok, checks } = checkConditions(step.conditions, facts);
      return { type: "onlyIf", ok, checks, summary: ok ? "True, it goes on" : "Not true, it ends here" };
    }
    case "if": {
      const { ok, checks } = checkConditions(step.conditions, facts);
      return { type: "if", ok, checks, summary: ok ? "Took “Yes”" : "Took “Otherwise”" };
    }
    case "wait":
      return { type: "wait", wakeAt: step.unit === "days" ? addLocalDays(scope.now, step.amount, scope.timezone) : scope.now + step.amount * HOUR_MS, summary: `Waits ${plural(step.amount, step.unit.slice(0, -1))}` };
    case "stop":
      return { type: "stop", summary: "This way ends here" };
  }
}

/** Plain text as the comment editor stores it: one paragraph per line, addresses as links. */
const commentDoc = (text: string) => ({
  type: "doc",
  content: text.split("\n").map((line) => ({
    type: "paragraph",
    // With one group, `split` puts every address at an odd place.
    content: line
      .split(LINK)
      .map((part, i) => ({ type: "text", text: part, ...(i % 2 === 1 ? { marks: [{ type: "link", attrs: { href: part } }] } : {}) }))
      .filter((node) => node.text !== ""),
  })),
});

export type StepEffect = { outputs?: Output[]; stamp?: string };
type Via = { auth: AuthContext; run: Doc<"workflowRuns">; stepId: string };

/** Writes what `planStep` decided. Conditions, waits and stops write nothing. */
export async function performStep(ctx: MutationCtx, plan: StepPlan, { subject }: StepScope, by: Via): Promise<StepEffect> {
  const { auth } = by;
  const { facts } = subject;
  switch (plan.type) {
    case "inbox": {
      const previewText = cutText(plan.text, INBOX_TEXT_MAX);
      const events = plan.to.map(({ _id }) => ({ recipientId: _id, type: "workflow" as const, previewText }));
      const told = await createNotifications(ctx, { orgId: auth.orgId, actorId: auth.userId, via: auth.via, ...noteAbout(subject), events });
      if (told.length < events.length) throw new Error("An Inbox message was not written");
      return {};
    }
    case "createTask": {
      const { taskId } = await postTask(ctx, auth, {
        title: plan.title,
        projectId: plan.projectId,
        assigneeIds: plan.assignees.map((user) => user._id),
        dueDate: plan.dueDate ?? undefined,
        defaultCategories: ["unstarted", "backlog"],
      });
      const created = (await ctx.db.get(taskId))!;
      for (const user of plan.today) await putOn(ctx, auth, created, facts.today, user);
      const values = { title: created.title, key: created.identifier, link: taskLink(created.identifier) };
      return { outputs: Object.entries(values).map(([name, value]) => ({ key: outputKey(by.stepId, name), value })) };
    }
    case "changeTask": {
      const { _id } = taskOf(subject);
      await updateTask(ctx, await loadTaskForWrite(ctx, _id, auth), plan.patch);
      // Its own change is not one somebody made: "nothing has changed" goes on from here.
      if (plan.patch.statusId === undefined) return {};
      return facts.unchanged ? { stamp: taskStamp((await ctx.db.get(_id))!) } : {};
    }
    case "today":
      for (const user of plan.to) await putOn(ctx, auth, taskOf(subject), facts.today, user);
      return {};
    case "comment":
      await postComment(ctx, await loadTaskForWrite(ctx, taskOf(subject)._id, auth), { content: commentDoc(plan.text) });
      return {};
    case "send":
      await post(ctx, by.run, by.stepId, plan);
      return {};
    case "skip":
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
