import { ConvexError } from "convex/values";
import { z } from "zod";
import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { SlackChannels } from "../connections";
import type { AuthContext } from "../lib/auth";
import { getWorkspaceRefsForAuth } from "../workspaceRefs";
import { PRIORITY_NAMES } from "../../lib/mcp/limits";
import { TASK_CATEGORIES, type TaskPriority } from "../tasks/model";
import { isClientRecipient, REQUEST_PREFIX, sameContent, type ChoiceField, type Condition, type Conditions, type Definition, type EmailRecipient, type Recipient, type StatusTarget, type Step, type Trigger } from "./model";

/**
 * A workflow as an agent reads and writes it over MCP: names instead of ids,
 * the steps of a way inside their "if", and nothing that has a default. What an
 * agent may not decide is not taken from it: a Slack channel that another
 * company reads, and that an email to a client needs no OK.
 */

// ─── The shape ───────────────────────────────────────────────────────────────

/** A draft may be half done, so what is not chosen yet may be empty; the check before going live asks for it. */
const words = z.array(z.string());
const conditionSchema = z.union(
  [
    z.strictObject({ field: z.enum(["status", "category", "priority", "project", "client", "assignee", "label"]), in: words }),
    z.strictObject({ field: z.enum(["status", "category", "priority", "project", "client", "assignee", "label"]), notIn: words }),
    z.strictObject({ field: z.enum(["project", "client", "assignee", "dueDate", "doneTasks"]), filled: z.boolean() }),
    z.strictObject({ titleContains: z.string() }),
    z.strictObject({ daysLate: z.union([z.strictObject({ moreThan: z.number() }), z.strictObject({ lessThan: z.number() })]) }),
    z.strictObject({ dueWithin: z.number() }),
    z.strictObject({ request: z.string(), is: z.string() }),
    z.strictObject({ request: z.string(), isNot: z.string() }),
    z.strictObject({ request: z.string(), contains: z.string() }),
    z.strictObject({ request: z.string(), filled: z.literal(true) }),
    z.strictObject({ unchanged: z.literal(true) }),
  ],
  { error: "not a condition; the forms are in fetch(\"workflows\")" },
);
type PlainCondition = z.infer<typeof conditionSchema>;
const conditions = { conditions: z.array(conditionSchema).optional(), match: z.enum(["all", "any"]).optional() };

const base = {
  ...conditions,
  subtasks: z.boolean().optional(),
  repeat: z.union([z.enum(["every", "once"]), z.strictObject({ afterDays: z.number() })]).optional(),
};
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const triggerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("task.status"), to: words, ...base }),
  z.strictObject({ type: z.literal("task.created"), ...base }),
  z.strictObject({ type: z.literal("task.priority"), to: z.array(z.enum(PRIORITY_NAMES)), ...base }),
  z.strictObject({ type: z.literal("task.stays"), in: words.optional(), days: z.number(), ...base }),
  z.strictObject({ type: z.literal("task.late"), days: z.number(), ...base }),
  z.strictObject({ type: z.literal("invoice.late"), days: z.number(), ...base }),
  z.strictObject({ type: z.literal("invoice.paid"), ...base }),
  z.strictObject({ type: z.literal("retainer.used"), percent: z.number(), ...base }),
  z.strictObject({ type: z.literal("client.created"), ...base }),
  z.strictObject({ type: z.literal("time.missing"), hours: z.number(), ...base }),
  z.strictObject({ type: z.literal("clock"), weekdays: z.array(z.enum(WEEKDAYS)).optional(), monthDay: z.number().optional(), hour: z.number(), each: z.enum(["once", "client"]).optional(), ...base }),
  z.strictObject({ type: z.literal("request"), ...base }),
]);
type PlainTrigger = z.infer<typeof triggerSchema>;

const id = { id: z.string().optional() };
/** "owner", "assignees" or a member's email; for an email also "client" and "client billing". Empty: not chosen yet. */
const to = z.string();
type PlainStep =
  | { id?: string; type: "inbox"; to: string; text: string }
  | { id?: string; type: "email"; to: string; subject: string; text: string }
  | { id?: string; type: "slack"; to?: string; channel?: string; text: string }
  | { id?: string; type: "createTask"; title: string; assignee?: string; dueInDays?: number; sameProject?: boolean; today?: boolean }
  | { id?: string; type: "changeTask"; status?: string; priority?: (typeof PRIORITY_NAMES)[number]; assignee?: string }
  | { id?: string; type: "today"; to: string }
  | { id?: string; type: "comment"; text: string }
  | { id?: string; type: "onlyIf"; conditions?: PlainCondition[]; match?: "all" | "any" }
  | { id?: string; type: "if"; conditions?: PlainCondition[]; match?: "all" | "any"; yes?: PlainStep[]; no?: PlainStep[] }
  | { id?: string; type: "wait"; days?: number; hours?: number }
  | { id?: string; type: "stop" };
const stepSchema: z.ZodType<PlainStep> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.strictObject({ ...id, type: z.literal("inbox"), to, text: z.string() }),
    z.strictObject({ ...id, type: z.literal("email"), to, subject: z.string(), text: z.string() }),
    z.strictObject({ ...id, type: z.literal("slack"), to: to.optional(), channel: z.string().optional(), text: z.string() }),
    z.strictObject({ ...id, type: z.literal("createTask"), title: z.string(), assignee: to.optional(), dueInDays: z.number().optional(), sameProject: z.boolean().optional(), today: z.boolean().optional() }),
    z.strictObject({ ...id, type: z.literal("changeTask"), status: z.string().optional(), priority: z.enum(PRIORITY_NAMES).optional(), assignee: z.string().optional() }),
    z.strictObject({ ...id, type: z.literal("today"), to }),
    z.strictObject({ ...id, type: z.literal("comment"), text: z.string() }),
    z.strictObject({ ...id, type: z.literal("onlyIf"), ...conditions }),
    z.strictObject({ ...id, type: z.literal("if"), ...conditions, yes: z.array(stepSchema).optional(), no: z.array(stepSchema).optional() }),
    z.strictObject({ ...id, type: z.literal("wait"), days: z.number().optional(), hours: z.number().optional() }),
    z.strictObject({ ...id, type: z.literal("stop") }),
  ]),
);

export type PlainWorkflow = { trigger: PlainTrigger | null; steps: PlainStep[] };

function parsed<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const [{ path, message }] = result.error.issues;
  throw new ConvexError(`${[name, ...path].join(".")}: ${message}. The forms are in fetch("workflows").`);
}

// ─── Names ───────────────────────────────────────────────────────────────────

type Table = "statuses" | "projects" | "clients" | "members" | "labels";
/** `name`: how it is written for an agent; `keys`: every way it may be named. */
type Row = { id: string; name: string; keys: string[]; archived?: boolean };
export type Names = Record<Table, Row[]>;

export async function namesFor(ctx: QueryCtx, auth: Pick<AuthContext, "orgId" | "userId">): Promise<Names> {
  const { refs } = await getWorkspaceRefsForAuth(ctx, auth);
  const rows = <T extends { _id: string }>(list: readonly T[], keysOf: (row: T) => (string | null)[]): Row[] =>
    list.map((row) => {
      const keys = keysOf(row).filter((key): key is string => key !== null);
      return { id: row._id, name: keys[0] ?? row._id, keys, archived: "archived" in row && row.archived === true };
    });
  return {
    statuses: rows(refs.statuses, ({ name }) => [name]),
    projects: rows(refs.projects, ({ code, name }) => [code, name]),
    clients: rows(refs.clients, ({ prefix, name }) => [prefix && `client:${prefix}`, name]),
    members: rows(refs.members, ({ email, name }) => [email, name]),
    labels: rows(refs.labels, ({ name }) => [name]),
  };
}

const NOUN: Record<Table, string> = { statuses: "status", projects: "project", clients: "client", members: "member", labels: "label" };

/** Who a name may mean; one in use wins over an archived one. */
function meant(names: Names, table: Table, value: string): Row[] {
  const wanted = value.trim().toLowerCase();
  const found = names[table].filter(({ keys }) => keys.some((key) => key.toLowerCase() === wanted));
  const inUse = found.filter(({ archived }) => !archived);
  return inUse.length > 0 ? inUse : found;
}

const RECORD_ID = /^[a-z0-9]{20,64}$/;

/** Never guesses. An id counts when it is the org's, or was in the draft before: a deleted one stays until a person replaces it. */
function idOf({ names, before }: Pick<Source, "names" | "before">, table: Table, value: string): string {
  if (names[table].some(({ id }) => id === value) || (RECORD_ID.test(value) && JSON.stringify(before).includes(`"${value}"`))) return value;
  const found = meant(names, table, value);
  if (found.length === 1) return found[0].id;
  if (found.length === 0) throw new ConvexError(`There is no ${NOUN[table]} “${value}”. The exact names are in fetch("workspace").${table === "members" ? " A coworker agent is one too, once an admin added it in Settings, Agents." : ""}`);
  throw new ConvexError(`“${value}” may be more than one ${NOUN[table]}. Use an id: ${found.map(({ id, keys }) => `${id} (${keys.join(", ")})`).join("; ")}.`);
}

/** Its name where that means only it, else its id. */
function nameOf(names: Names, table: Table, value: string): string {
  const name = names[table].find(({ id }) => id === value)?.name;
  const found = name === undefined ? [] : meant(names, table, name);
  return found.length === 1 && found[0].id === value ? name! : value;
}

const CATEGORY = "category:";
const TABLE_OF: Partial<Record<ChoiceField, Table>> = { status: "statuses", project: "projects", client: "clients", assignee: "members", label: "labels" };

// ─── Reading ─────────────────────────────────────────────────────────────────

function plainCondition(names: Names, condition: Condition): PlainCondition {
  switch (condition.kind) {
    case "choice": {
      const { field, op, values } = condition;
      const table = TABLE_OF[field];
      const plain = values.map((value) => (table ? nameOf(names, table, value) : field === "priority" ? (PRIORITY_NAMES[Number(value)] ?? value) : value));
      return op === "in" ? { field, in: plain } : { field, notIn: plain };
    }
    case "filled":
      return { field: condition.field, filled: condition.filled };
    case "title":
      return { titleContains: condition.contains };
    case "daysLate":
      return { daysLate: condition.op === "moreThan" ? { moreThan: condition.days } : { lessThan: condition.days } };
    case "dueWithin":
      return { dueWithin: condition.days };
    case "request": {
      const request = condition.field.slice(REQUEST_PREFIX.length);
      if (condition.op === "filled") return { request, filled: true };
      return condition.op === "is" ? { request, is: condition.value } : condition.op === "isNot" ? { request, isNot: condition.value } : { request, contains: condition.value };
    }
    case "unchanged":
      return { unchanged: true };
  }
}

const plainConditions = (names: Names, { join, items }: Conditions) => ({
  ...(items.length > 0 ? { conditions: items.map((item) => plainCondition(names, item)) } : {}),
  ...(join === "any" ? { match: join } : {}),
});

const plainTargets = (names: Names, targets: readonly StatusTarget[]): string[] => targets.map((target) => (target.kind === "status" ? nameOf(names, "statuses", target.statusId) : CATEGORY + target.category));

function plainTrigger(names: Names, trigger: Trigger): PlainTrigger {
  const { repeat } = trigger;
  const rest = {
    ...plainConditions(names, trigger.scope),
    ...(trigger.subtasks ? { subtasks: true } : {}),
    ...(repeat.mode === "once" ? { repeat: "once" as const } : repeat.mode === "afterDays" ? { repeat: { afterDays: repeat.days } } : {}),
  };
  switch (trigger.type) {
    case "task.status":
      return { type: trigger.type, to: plainTargets(names, trigger.to), ...rest };
    case "task.priority":
      return { type: trigger.type, to: trigger.to.map((priority) => PRIORITY_NAMES[priority]), ...rest };
    case "task.stays":
      return { type: trigger.type, ...(trigger.in.length > 0 ? { in: plainTargets(names, trigger.in) } : {}), days: trigger.days, ...rest };
    case "task.late":
    case "invoice.late":
      return { type: trigger.type, days: trigger.days, ...rest };
    case "retainer.used":
      return { type: trigger.type, percent: trigger.percent, ...rest };
    case "time.missing":
      return { type: trigger.type, hours: trigger.hours, ...rest };
    case "clock":
      return {
        type: trigger.type,
        ...(trigger.every === "week" ? { weekdays: trigger.weekdays.map((day) => WEEKDAYS[day]) } : { monthDay: trigger.monthDay }),
        hour: trigger.hour,
        ...(trigger.each === "client" ? { each: trigger.each } : {}),
        ...rest,
      };
    default:
      return { type: trigger.type, ...rest };
  }
}

function plainRecipient(names: Names, recipient: EmailRecipient | null): string {
  switch (recipient?.kind) {
    case undefined:
      return "";
    case "clientContact":
      return "client";
    case "clientBilling":
      return "client billing";
    case "user":
      return nameOf(names, "members", recipient.userId);
    default:
      return recipient!.kind;
  }
}

function plainStep(names: Names, steps: readonly Step[], step: Step): PlainStep {
  const { id } = step;
  switch (step.type) {
    case "inbox":
      return { id, type: step.type, to: plainRecipient(names, step.to), text: step.text };
    case "email":
      return { id, type: step.type, to: plainRecipient(names, step.to), subject: step.subject, text: step.text };
    case "slack":
      return { id, type: step.type, ...(step.to?.kind === "channel" ? { channel: step.to.name } : step.to ? { to: plainRecipient(names, step.to) } : {}), text: step.text };
    case "createTask":
      return {
        id,
        type: step.type,
        title: step.title,
        ...(step.assignee ? { assignee: plainRecipient(names, step.assignee) } : {}),
        ...(step.dueInDays === null ? {} : { dueInDays: step.dueInDays }),
        sameProject: step.sameProject,
        ...(step.onToday ? { today: true } : {}),
      };
    case "changeTask": {
      const { change } = step;
      if (change.field === "priority") return { id, type: step.type, priority: PRIORITY_NAMES[change.priority] };
      if (change.field === "status") return { id, type: step.type, status: change.statusId ? nameOf(names, "statuses", change.statusId) : "" };
      return { id, type: step.type, assignee: change.userId ? nameOf(names, "members", change.userId) : "" };
    }
    case "today":
      return { id, type: step.type, to: plainRecipient(names, step.to) };
    case "comment":
      return { id, type: step.type, text: step.text };
    case "onlyIf":
      return { id, type: step.type, ...plainConditions(names, step.conditions) };
    case "if":
      return { id, type: step.type, ...plainConditions(names, step.conditions), yes: plainWay(names, steps, id, "yes"), no: plainWay(names, steps, id, "no") };
    case "wait":
      return { id, type: step.type, ...(step.unit === "days" ? { days: step.amount } : { hours: step.amount }) };
    case "stop":
      return { id, type: step.type };
  }
}

const plainWay = (names: Names, steps: readonly Step[], parentId: string | null, branch: "yes" | "no" | null): PlainStep[] =>
  steps.filter((step) => step.parentId === parentId && step.branch === branch).map((step) => plainStep(names, steps, step));

export const toPlain = (names: Names, { trigger, steps }: Definition): PlainWorkflow => ({ trigger: trigger && plainTrigger(names, trigger), steps: plainWay(names, steps, null, null) });

// ─── Writing ─────────────────────────────────────────────────────────────────

/** What a plain workflow is read with: the org's names, the draft it replaces, and Slack's channels when a step names one. */
type Source = { names: Names; before: Definition; slack: SlackChannels | null };

/** Whether `steps`, as an agent wrote them, send to a Slack channel. */
export function namesChannel(steps: unknown): boolean {
  const inSteps = (list: readonly PlainStep[]): boolean => list.some((step) => (step.type === "slack" ? Boolean(step.channel) : step.type === "if" && (inSteps(step.yes ?? []) || inSteps(step.no ?? []))));
  return steps !== undefined && inSteps(parsed(z.array(stepSchema), steps, "steps"));
}

type Channel = Extract<Extract<Step, { type: "slack" }>["to"], { kind: "channel" }>;
const CHANNELS_NAMED = 40;

/** The one the step had stays. Null, so still to choose, while Slack cannot be asked. */
function channelFrom(slack: SlackChannels | null, given: string, had: Channel | null): Channel | null {
  const name = given.trim().replace(/^#/, "").toLowerCase();
  if (had?.name === name) return had;
  if (!slack?.ok) return null;
  const found = slack.channels.find((channel) => channel.name === name);
  if (!found) {
    const some = slack.channels.slice(0, CHANNELS_NAMED).map((channel) => `#${channel.name}`);
    throw new ConvexError(`There is no Slack channel “#${name}”; a private one is there once the app was invited to it. ${slack.channels.length > some.length ? "Some" : "All"} of them: ${some.join(", ") || "none"}.`);
  }
  if (found.isShared) throw new ConvexError(`People of another company read #${name}, so only a person can choose it, in the app. Leave channel out and tell them.`);
  return { kind: "channel", id: found.id, name: found.name, isShared: false };
}

function conditionFrom(source: Source, plain: PlainCondition): Condition {
  if ("request" in plain) {
    const field = plain.request.startsWith(REQUEST_PREFIX) ? plain.request : REQUEST_PREFIX + plain.request;
    if ("is" in plain) return { kind: "request", field, op: "is", value: plain.is };
    if ("isNot" in plain) return { kind: "request", field, op: "isNot", value: plain.isNot };
    return "contains" in plain ? { kind: "request", field, op: "contains", value: plain.contains } : { kind: "request", field, op: "filled", value: "" };
  }
  if ("titleContains" in plain) return { kind: "title", contains: plain.titleContains };
  if ("daysLate" in plain) return "moreThan" in plain.daysLate ? { kind: "daysLate", op: "moreThan", days: plain.daysLate.moreThan } : { kind: "daysLate", op: "lessThan", days: plain.daysLate.lessThan };
  if ("dueWithin" in plain) return { kind: "dueWithin", days: plain.dueWithin };
  if ("unchanged" in plain) return { kind: "unchanged" };
  if ("filled" in plain) return { kind: "filled", field: plain.field, filled: plain.filled };
  const { field } = plain;
  const [op, given] = "in" in plain ? (["in", plain.in] as const) : (["notIn", plain.notIn] as const);
  return { kind: "choice", field, op, values: given.map((value) => choiceFrom(source, field, value)) };
}

function choiceFrom(source: Source, field: ChoiceField, value: string): string {
  const table = TABLE_OF[field];
  if (table) return idOf(source, table, value);
  if (field === "priority") {
    const priority = (PRIORITY_NAMES as readonly string[]).indexOf(value.toLowerCase());
    if (priority === -1) throw new ConvexError(`There is no priority “${value}”. Use ${PRIORITY_NAMES.join(", ")}.`);
    return String(priority);
  }
  return categoryFrom(value);
}

function categoryFrom(value: string) {
  const category = TASK_CATEGORIES.find((name) => name === value.toLowerCase());
  if (!category) throw new ConvexError(`There is no status category “${value}”. Use ${TASK_CATEGORIES.join(", ")}.`);
  return category;
}

const conditionsFrom = (source: Source, plain: { conditions?: PlainCondition[]; match?: "all" | "any" }): Conditions => ({ join: plain.match ?? "all", items: (plain.conditions ?? []).map((item) => conditionFrom(source, item)) });

const targetsFrom = (source: Source, plain: readonly string[]): StatusTarget[] =>
  plain.map((value) =>
    value.toLowerCase().startsWith(CATEGORY)
      ? { kind: "category", category: categoryFrom(value.slice(CATEGORY.length).trim()) }
      : { kind: "status", statusId: idOf(source, "statuses", value) as Id<"statuses"> },
  );

function triggerFrom(source: Source, plain: PlainTrigger): Trigger {
  const { repeat } = plain;
  const rest = {
    scope: conditionsFrom(source, plain),
    subtasks: plain.subtasks ?? false,
    repeat: repeat === "once" ? { mode: "once" as const } : typeof repeat === "object" ? { mode: "afterDays" as const, days: repeat.afterDays } : { mode: "every" as const },
  };
  switch (plain.type) {
    case "task.status":
      return { type: plain.type, to: targetsFrom(source, plain.to), ...rest };
    case "task.priority":
      return { type: plain.type, to: plain.to.map((name) => PRIORITY_NAMES.indexOf(name) as TaskPriority), ...rest };
    case "task.stays":
      return { type: plain.type, in: targetsFrom(source, plain.in ?? []), days: plain.days, ...rest };
    case "task.late":
    case "invoice.late":
      return { type: plain.type, days: plain.days, ...rest };
    case "retainer.used":
      return { type: plain.type, percent: plain.percent, ...rest };
    case "time.missing":
      return { type: plain.type, hours: plain.hours, ...rest };
    case "clock": {
      const { weekdays, monthDay } = plain;
      if ((weekdays === undefined) === (monthDay === undefined)) throw new ConvexError("trigger: a clock needs weekdays or monthDay, one of them.");
      const every = weekdays ? ("week" as const) : ("month" as const);
      return { type: plain.type, every, weekdays: (weekdays ?? []).map((day) => WEEKDAYS.indexOf(day)), monthDay: monthDay ?? 1, hour: plain.hour, each: plain.each ?? "once", ...rest };
    }
    default:
      return { type: plain.type, ...rest };
  }
}

/** Empty: nobody chosen yet, which the check before going live asks about. */
function recipientFrom(source: Source, value: string | undefined): Recipient | null {
  if (!value) return null;
  if (value === "assignees" || value === "owner") return { kind: value };
  return { kind: "user", userId: idOf(source, "members", value) as Id<"users"> };
}

function emailRecipientFrom(source: Source, value: string): EmailRecipient | null {
  return value === "client" ? { kind: "clientContact" } : value === "client billing" ? { kind: "clientBilling" } : recipientFrom(source, value);
}

/**
 * A part that is not given stays as it is in `before`, the draft it replaces.
 * But any change may be what an email to a client says, or when it goes, so
 * after one a person has to say again that it needs no OK.
 */
export function fromPlain(names: Names, given: { trigger?: unknown; steps?: unknown }, before: Definition, slack: SlackChannels | null = null): Definition {
  const source = { names, before, slack };
  const definition: Definition = {
    trigger: given.trigger === undefined ? before.trigger : given.trigger === null ? null : triggerFrom(source, parsed(triggerSchema, given.trigger, "trigger")),
    steps: given.steps === undefined ? before.steps : stepsFrom(source, parsed(z.array(stepSchema), given.steps, "steps")),
  };
  if (sameContent(definition, before)) return before;
  return { ...definition, steps: definition.steps.map((step) => (goesUnread(step) ? { ...step, ask: true } : step)) };
}

export const isClientEmail = (step: Step): step is Extract<Step, { type: "email" }> => step.type === "email" && step.to !== null && isClientRecipient(step.to);
/** An email to a client that nobody reads first. */
export const goesUnread = (step: Step): boolean => isClientEmail(step) && !step.ask;

function stepsFrom(source: Source, plain: readonly PlainStep[]): Step[] {
  const taken = new Set<string>();
  const collect = (list: readonly PlainStep[]): void => {
    for (const step of list) {
      if (step.id) taken.add(step.id);
      if (step.type === "if") [step.yes, step.no].forEach((way) => collect(way ?? []));
    }
  };
  collect(plain);
  let next = 1;
  const newId = (): string => {
    while (taken.has(`s${next}`)) next += 1;
    taken.add(`s${next}`);
    return `s${next}`;
  };

  const steps: Step[] = [];
  const add = (list: readonly PlainStep[], parentId: string | null, branch: "yes" | "no" | null): void => {
    for (const step of list) {
      const place = { id: step.id ?? newId(), parentId, branch };
      steps.push({ ...place, ...contentFrom(source, step) });
      if (step.type === "if") {
        add(step.yes ?? [], place.id, "yes");
        add(step.no ?? [], place.id, "no");
      }
    }
  };
  add(plain, null, null);
  return steps;
}

type Content = Step extends infer S ? (S extends Step ? Omit<S, "id" | "parentId" | "branch"> : never) : never;

/** Whether an email asks for an OK is a person's choice, so it is taken from the same step in `before`. */
function contentFrom(source: Source, step: PlainStep): Content {
  const was = source.before.steps.find(({ id }) => id === step.id);
  switch (step.type) {
    case "inbox":
      return { type: step.type, to: recipientFrom(source, step.to), text: step.text };
    case "email":
      return { type: step.type, to: emailRecipientFrom(source, step.to), subject: step.subject, text: step.text, ask: was?.type === "email" ? was.ask : true };
    case "slack": {
      const had = was?.type === "slack" && was.to?.kind === "channel" ? was.to : null;
      return { type: step.type, to: step.channel ? channelFrom(source.slack, step.channel, had) : recipientFrom(source, step.to), text: step.text };
    }
    case "createTask":
      return { type: step.type, title: step.title, assignee: recipientFrom(source, step.assignee), dueInDays: step.dueInDays ?? null, sameProject: step.sameProject ?? true, onToday: step.today ?? false };
    case "changeTask": {
      const { status, priority, assignee } = step;
      if ([status, priority, assignee].filter((value) => value !== undefined).length !== 1) throw new ConvexError("A changeTask step changes one of status, priority or assignee. Use a step for each.");
      if (priority !== undefined) return { type: step.type, change: { field: "priority", priority: PRIORITY_NAMES.indexOf(priority) as TaskPriority } };
      if (status !== undefined) return { type: step.type, change: { field: "status", statusId: status ? (idOf(source, "statuses", status) as Id<"statuses">) : null } };
      return { type: step.type, change: { field: "assignee", userId: assignee ? (idOf(source, "members", assignee) as Id<"users">) : null } };
    }
    case "today":
      return { type: step.type, to: recipientFrom(source, step.to) };
    case "comment":
      return { type: step.type, text: step.text };
    case "onlyIf":
    case "if":
      return { type: step.type, conditions: conditionsFrom(source, step) };
    case "wait": {
      if ((step.days === undefined) === (step.hours === undefined)) throw new ConvexError("A wait step needs days or hours, one of them.");
      return { type: step.type, amount: (step.days ?? step.hours)!, unit: step.days === undefined ? "hours" : "days" };
    }
    case "stop":
      return { type: step.type };
  }
}
