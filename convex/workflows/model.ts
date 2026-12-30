import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { formatShortDate } from "../../lib/format";
import { taskCategoryValidator, taskPriorityValidator, type TaskCategory } from "../tasks/model";

/**
 * Pure workflow domain (docs/prd-workflows.md): what a workflow is made of,
 * the order its steps run in, conditions, the text fields and when a record
 * may start it again. No `ctx`, no database. The schema, the engine, the
 * publish check and the test run all build on this.
 */

// ─── Limits ──────────────────────────────────────────────────────────────────

export const WORKFLOWS_PER_ORG_MAX = 200;
export const NAME_MAX = 120;
export const STEPS_MAX = 50;
export const CONDITIONS_MAX = 20;
export const VALUES_MAX = 50;
export const TEXT_MAX = 5000;
export const SUBJECT_MAX = 200;
export const DAYS_MAX = 365;
/** Characters of a definition: every workflow of an org has to fit in one read. */
export const DEFINITION_MAX = 32_000;
/** Workflows that may start one another in a row; the same one never starts twice in a chain. */
export const CHAIN_MAX = 5;

// ─── Conditions ──────────────────────────────────────────────────────────────

/** Fields whose value is one of a list: record ids, category or priority values. */
const choiceFieldValidator = v.union(
  v.literal("status"),
  v.literal("category"),
  v.literal("priority"),
  v.literal("project"),
  v.literal("client"),
  v.literal("assignee"),
  v.literal("label"),
);
export type ChoiceField = Infer<typeof choiceFieldValidator>;

export const conditionValidator = v.union(
  v.object({ kind: v.literal("choice"), field: choiceFieldValidator, op: v.union(v.literal("in"), v.literal("notIn")), values: v.array(v.string()) }),
  v.object({
    kind: v.literal("filled"),
    field: v.union(v.literal("project"), v.literal("client"), v.literal("assignee"), v.literal("dueDate"), v.literal("doneTasks")),
    filled: v.boolean(),
  }),
  v.object({ kind: v.literal("title"), contains: v.string() }),
  v.object({ kind: v.literal("daysLate"), op: v.union(v.literal("moreThan"), v.literal("lessThan")), days: v.number() }),
  v.object({ kind: v.literal("dueWithin"), days: v.number() }),
  /** A field of an incoming request. */
  v.object({ kind: v.literal("request"), field: v.string(), op: v.union(v.literal("is"), v.literal("isNot"), v.literal("contains"), v.literal("filled")), value: v.string() }),
  /** It stands as it did when the run started: nobody moved the task or its due date, or paid the invoice. Only for steps, never for the trigger. */
  v.object({ kind: v.literal("unchanged") }),
);
export type Condition = Infer<typeof conditionValidator>;

export const conditionsValidator = v.object({
  join: v.union(v.literal("all"), v.literal("any")),
  items: v.array(conditionValidator),
});
export type Conditions = Infer<typeof conditionsValidator>;

// ─── Trigger ─────────────────────────────────────────────────────────────────

/** A status of the org, or every status of a category: "Done" is the completed category, whatever it is called. */
export const statusTargetValidator = v.union(
  v.object({ kind: v.literal("status"), statusId: v.id("statuses") }),
  v.object({ kind: v.literal("category"), category: taskCategoryValidator }),
);
export type StatusTarget = Infer<typeof statusTargetValidator>;

export const repeatValidator = v.union(
  /** Each time it happens; for "stays" and "late", once each time it gets stuck or late. */
  v.object({ mode: v.literal("every") }),
  /** Once per record, ever. */
  v.object({ mode: v.literal("once") }),
  /** Again after some days while it lasts ("stays" and "late" only). */
  v.object({ mode: v.literal("afterDays"), days: v.number() }),
);
export type Repeat = Infer<typeof repeatValidator>;

const triggerBase = {
  /** Narrows the trigger; what does not fit leaves no run. */
  scope: conditionsValidator,
  /** Sub-tasks start nothing unless asked for. */
  subtasks: v.boolean(),
  repeat: repeatValidator,
};

export const triggerValidator = v.union(
  v.object({ type: v.literal("task.status"), to: v.array(statusTargetValidator), ...triggerBase }),
  v.object({ type: v.literal("task.created"), ...triggerBase }),
  /** It gets one of these priorities, or is made with it. */
  v.object({ type: v.literal("task.priority"), to: v.array(taskPriorityValidator), ...triggerBase }),
  /** `in` empty = any planned or started status. */
  v.object({ type: v.literal("task.stays"), in: v.array(statusTargetValidator), days: v.number(), ...triggerBase }),
  v.object({ type: v.literal("task.late"), days: v.number(), ...triggerBase }),
  /** Sent, not paid, and this many days past its due date. */
  v.object({ type: v.literal("invoice.late"), days: v.number(), ...triggerBase }),
  v.object({ type: v.literal("invoice.paid"), ...triggerBase }),
  /** This much of the hours of its period is used; once each period. */
  v.object({ type: v.literal("retainer.used"), percent: v.number(), ...triggerBase }),
  v.object({ type: v.literal("client.created"), ...triggerBase }),
  /** Somebody tracked less than this on their last working day. */
  v.object({ type: v.literal("time.missing"), hours: v.number(), ...triggerBase }),
  /** At a full hour of the org's day; a month without `monthDay` takes its last day. */
  v.object({
    type: v.literal("clock"),
    every: v.union(v.literal("week"), v.literal("month")),
    /** 0 = Sunday. */
    weekdays: v.array(v.number()),
    monthDay: v.number(),
    hour: v.number(),
    /** One run, or one for each client. */
    each: v.union(v.literal("once"), v.literal("client")),
    ...triggerBase,
  }),
  /** Something outside calls the workflow's own address. */
  v.object({ type: v.literal("request"), ...triggerBase }),
);
export type Trigger = Infer<typeof triggerValidator>;
export type TriggerType = Trigger["type"];
export const triggerTypeValidator = v.union(
  v.literal("task.status"),
  v.literal("task.created"),
  v.literal("task.priority"),
  v.literal("task.stays"),
  v.literal("task.late"),
  v.literal("invoice.late"),
  v.literal("invoice.paid"),
  v.literal("retainer.used"),
  v.literal("client.created"),
  v.literal("time.missing"),
  v.literal("clock"),
  v.literal("request"),
);

/** Triggers the morning check looks for: they have no event of their own. */
export const DAILY_TYPES = ["task.stays", "task.late", "invoice.late", "retainer.used", "time.missing"] as const;
export type DailyTrigger = Extract<Trigger, { type: (typeof DAILY_TYPES)[number] }>;
export const isDaily = (trigger: Trigger): trigger is DailyTrigger => (DAILY_TYPES as readonly TriggerType[]).includes(trigger.type);
/** The ones that count days, so one may hold for long and start again while it does. */
export type LastingTrigger = Extract<Trigger, { type: "task.stays" | "task.late" | "invoice.late" }>;
export const isLasting = (trigger: Trigger): trigger is LastingTrigger => trigger.type === "task.stays" || trigger.type === "task.late" || trigger.type === "invoice.late";

// ─── What a run is about ─────────────────────────────────────────────────────

export const subjectRefValidator = v.union(
  v.object({ kind: v.literal("task"), id: v.id("tasks") }),
  /** `unpaid`: only as long as it waits for its money. */
  v.object({ kind: v.literal("invoice"), id: v.id("invoices"), unpaid: v.boolean() }),
  /** A retainer, in the period of a day. */
  v.object({ kind: v.literal("project"), id: v.id("projects"), day: v.string() }),
  /** A client, and the week before a moment. */
  v.object({ kind: v.literal("client"), id: v.id("clients"), at: v.number() }),
  /** Somebody and the day they tracked too little on. */
  v.object({ kind: v.literal("member"), id: v.id("users"), day: v.string() }),
  v.object({ kind: v.literal("moment"), id: v.string(), day: v.string() }),
  v.object({ kind: v.literal("request"), id: v.string(), data: v.array(v.object({ key: v.string(), value: v.string() })) }),
);
export type SubjectRef = Infer<typeof subjectRefValidator>;
export type SubjectKind = SubjectRef["kind"];

/** What may have one open run at a time: somebody's days are apart from each other. */
export const subjectIdOf = (ref: SubjectRef): string => (ref.kind === "member" ? `${ref.id}:${ref.day}` : ref.id);

export function subjectKindOf(trigger: Trigger): SubjectKind {
  switch (trigger.type) {
    case "invoice.late":
    case "invoice.paid":
      return "invoice";
    case "retainer.used":
      return "project";
    case "client.created":
      return "client";
    case "time.missing":
      return "member";
    case "clock":
      return trigger.each === "client" ? "client" : "moment";
    case "request":
      return "request";
    default:
      return "task";
  }
}

type SubjectInfo = {
  /** "This workflow is about …" */
  noun: string;
  /** What a text may use, and what a person calls it. */
  fields: Record<string, string>;
  /** The conditions that make sense for it. */
  choices: readonly ChoiceField[];
  filled: readonly Extract<Condition, { kind: "filled" }>["field"][];
  others: readonly Exclude<Condition["kind"], "choice" | "filled">[];
  hasClient: boolean;
  hasProject: boolean;
  /** Who "assignees" are; null when it has nobody. */
  people: string | null;
};

const CLIENT_FIELDS = { client: "Client", contact: "Client contact" };

export const SUBJECTS: Record<SubjectKind, SubjectInfo> = {
  task: {
    noun: "a task",
    fields: {
      title: "Task title",
      key: "Task number",
      link: "Link to the task",
      status: "Status",
      priority: "Priority",
      project: "Project",
      ...CLIENT_FIELDS,
      assignee: "Assignee",
      due: "Due date",
      daysLate: "Days late",
      daysInStatus: "Days in this status",
    },
    choices: ["status", "category", "priority", "project", "client", "assignee", "label"],
    filled: ["project", "client", "assignee", "dueDate"],
    others: ["title", "daysLate", "dueWithin", "unchanged"],
    hasClient: true,
    hasProject: true,
    people: "Its assignees",
  },
  invoice: {
    noun: "an invoice",
    fields: { number: "Invoice number", amount: "Amount", due: "Due date", daysLate: "Days late", ...CLIENT_FIELDS, project: "Project", link: "Link to the invoice" },
    choices: ["client", "project"],
    filled: [],
    others: ["daysLate", "unchanged"],
    hasClient: true,
    hasProject: true,
    people: null,
  },
  project: {
    noun: "a retainer",
    fields: { project: "Project", ...CLIENT_FIELDS, period: "Period", used: "Hours used", included: "Hours included", left: "Hours left", percent: "Percent used", link: "Link to the project" },
    choices: ["client", "project"],
    filled: [],
    others: [],
    hasClient: true,
    hasProject: true,
    people: null,
  },
  client: {
    noun: "a client",
    fields: { ...CLIENT_FIELDS, doneTasks: "Tasks done in the last 7 days", link: "Link to the client" },
    choices: ["client"],
    filled: ["doneTasks"],
    others: [],
    hasClient: true,
    hasProject: false,
    people: null,
  },
  member: {
    noun: "somebody’s day",
    fields: { person: "Person", day: "Day", tracked: "Time tracked", link: "Link to their time" },
    choices: ["assignee"],
    filled: [],
    others: [],
    hasClient: false,
    hasProject: false,
    people: "The person",
  },
  moment: { noun: "a set time", fields: { date: "Date" }, choices: [], filled: [], others: [], hasClient: false, hasProject: false, people: null },
  request: { noun: "an incoming request", fields: {}, choices: [], filled: [], others: ["request"], hasClient: false, hasProject: false, people: null },
};

/** `{{data.customer.name}}`: what an incoming request brought. */
export const REQUEST_PREFIX = "data.";

export function conditionFits(kind: SubjectKind, condition: Condition): boolean {
  const { choices, filled, others } = SUBJECTS[kind];
  if (condition.kind === "choice") return choices.includes(condition.field);
  if (condition.kind === "filled") return filled.includes(condition.field);
  return others.includes(condition.kind);
}

// ─── Steps ───────────────────────────────────────────────────────────────────

export const recipientValidator = v.union(
  v.object({ kind: v.literal("assignees") }),
  v.object({ kind: v.literal("owner") }),
  v.object({ kind: v.literal("user"), userId: v.id("users") }),
);
export type Recipient = Infer<typeof recipientValidator>;

/** Who an email goes to: somebody of the task's client, or somebody of the team. */
export const emailRecipientValidator = v.union(v.object({ kind: v.literal("clientContact") }), v.object({ kind: v.literal("clientBilling") }), ...recipientValidator.members);
export type EmailRecipient = Infer<typeof emailRecipientValidator>;
export const isClientRecipient = (to: EmailRecipient): to is Extract<EmailRecipient, { kind: "clientContact" | "clientBilling" }> => to.kind === "clientContact" || to.kind === "clientBilling";

/** `isShared`: people of another company read it, and whoever chose it knew. */
const slackChannelValidator = v.object({ kind: v.literal("channel"), id: v.string(), name: v.string(), isShared: v.boolean() });

/**
 * Steps are a flat list: a step inside a branch names its "if" step
 * (`parentId`, which comes before it) and the way (`branch`). Steps of one way
 * run in list order; after the last one the ways join again.
 */
const stepBase = {
  id: v.string(),
  parentId: v.union(v.string(), v.null()),
  branch: v.union(v.literal("yes"), v.literal("no"), v.null()),
};

export const stepValidator = v.union(
  v.object({ ...stepBase, type: v.literal("inbox"), to: v.union(recipientValidator, v.null()), text: v.string() }),
  v.object({
    ...stepBase,
    type: v.literal("createTask"),
    title: v.string(),
    assignee: v.union(recipientValidator, v.null()),
    /** Days after the run gets here; null = no due date. */
    dueInDays: v.union(v.number(), v.null()),
    sameProject: v.boolean(),
    onToday: v.boolean(),
  }),
  v.object({
    ...stepBase,
    type: v.literal("changeTask"),
    change: v.union(
      v.object({ field: v.literal("status"), statusId: v.union(v.id("statuses"), v.null()) }),
      v.object({ field: v.literal("priority"), priority: taskPriorityValidator }),
      v.object({ field: v.literal("assignee"), userId: v.union(v.id("users"), v.null()) }),
    ),
  }),
  v.object({ ...stepBase, type: v.literal("today"), to: v.union(recipientValidator, v.null()) }),
  v.object({ ...stepBase, type: v.literal("comment"), text: v.string() }),
  v.object({
    ...stepBase,
    type: v.literal("email"),
    to: v.union(emailRecipientValidator, v.null()),
    subject: v.string(),
    text: v.string(),
    /** An email to a client waits for the OK of an admin. */
    ask: v.boolean(),
  }),
  v.object({ ...stepBase, type: v.literal("slack"), to: v.union(slackChannelValidator, ...recipientValidator.members, v.null()), text: v.string() }),
  v.object({ ...stepBase, type: v.literal("onlyIf"), conditions: conditionsValidator }),
  v.object({ ...stepBase, type: v.literal("if"), conditions: conditionsValidator }),
  v.object({ ...stepBase, type: v.literal("wait"), amount: v.number(), unit: v.union(v.literal("hours"), v.literal("days")) }),
  v.object({ ...stepBase, type: v.literal("stop") }),
);
export type Step = Infer<typeof stepValidator>;
export type StepType = Step["type"];

export const definitionValidator = v.object({
  trigger: v.union(triggerValidator, v.null()),
  steps: v.array(stepValidator),
});
export type Definition = Infer<typeof definitionValidator>;
export const EMPTY_DEFINITION: Definition = { trigger: null, steps: [] };

/** Same content, whatever order the keys came in: the database returns them sorted. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => Object.hasOwn(y, key) && sameContent(x[key], y[key]));
}

// ─── Messages ────────────────────────────────────────────────────────────────

export const connectionKindValidator = v.union(v.literal("slack"), v.literal("email"));
export type ConnectionKind = Infer<typeof connectionKindValidator>;

export const slackTargetValidator = v.union(slackChannelValidator, v.object({ kind: v.literal("member"), name: v.string(), email: v.string() }));
export type SlackTarget = Infer<typeof slackTargetValidator>;

/** One message to one place, as it leaves. */
export const messageContentValidator = v.union(
  v.object({ kind: v.literal("slack"), to: slackTargetValidator, text: v.string() }),
  v.object({ kind: v.literal("email"), to: v.object({ name: v.string(), email: v.string() }), subject: v.string(), text: v.string() }),
);
export type MessageContent = Infer<typeof messageContentValidator>;

/** A person who just said yes can still take it back. */
export const UNDO_MS = 10_000;
/** Emails somebody can decide about in one go. */
export const DECIDE_AT_ONCE_MAX = 50;

export const messageStatusValidator = v.union(
  /** Waits for the OK of an admin. */
  v.literal("asking"),
  v.literal("queued"),
  v.literal("sending"),
  /** Its workflow is off; it goes out when that is on again. */
  v.literal("held"),
  v.literal("sent"),
  v.literal("failed"),
  /** A person said no, or its client gets no automatic email. */
  v.literal("skipped"),
  /** Its run ended, or another message took its place. */
  v.literal("dropped"),
);

export const isEmailAddress = (text: string): boolean => text.length <= 254 && /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\.]{2,}$/.test(text);

/** "Anna Kiss (anna@example.com)" or "#design". */
export const messageTo = ({ to }: MessageContent): string => ("id" in to ? `#${to.name}` : `${to.name} (${to.email})`);

// ─── Runs ────────────────────────────────────────────────────────────────────

export const runStatusValidator = v.union(
  v.literal("running"),
  v.literal("waiting"),
  /** An email of its step waits for the OK of an admin. */
  v.literal("asking"),
  /** The messages of its step are on their way. */
  v.literal("sending"),
  /** Its workflow is off; it goes on when that is on again. */
  v.literal("paused"),
  v.literal("done"),
  /** A condition was not true, or the task is gone. */
  v.literal("ended"),
  /** By hand, or with its workflow. */
  v.literal("stopped"),
  v.literal("failed"),
);
export type RunStatus = Infer<typeof runStatusValidator>;

/** `{{step.<id>.link}}` and the like: what a step left for the ones after it. */
export const outputValidator = v.object({ key: v.string(), value: v.string() });
export type Output = Infer<typeof outputValidator>;

export const checkedValidator = v.object({ ok: v.boolean(), text: v.string() });
export type Checked = Infer<typeof checkedValidator>;

/** Its step wrote messages, and it goes on when they left (messages.ts). */
export const isSendingRun = (status: RunStatus): boolean => status === "asking" || status === "sending";
export const isOpenRun = (status: RunStatus): boolean => status === "running" || status === "waiting" || status === "paused" || isSendingRun(status);

// ─── The order of steps ──────────────────────────────────────────────────────

const STEP_ID = /^[A-Za-z0-9]{1,32}$/;

/** Why the list is not a tree of steps, or null. Refused on every save: the engine relies on it. */
export function structureProblem(steps: readonly Step[]): string | null {
  if (steps.length > STEPS_MAX) return `A workflow has at most ${STEPS_MAX} steps.`;
  const seen = new Map<string, Step>();
  for (const step of steps) {
    if (!STEP_ID.test(step.id) || seen.has(step.id)) return "Every step needs its own id.";
    if ((step.parentId === null) !== (step.branch === null)) return "A step inside a branch needs both its parent and its way.";
    if (step.parentId !== null && seen.get(step.parentId)?.type !== "if") return "A branch belongs to an “If” step before it.";
    seen.set(step.id, step);
  }
  return null;
}

const sameWay = (a: Step, b: Step) => a.parentId === b.parentId && a.branch === b.branch;

export function findStep(steps: readonly Step[], id: string | null): Step | null {
  return steps.find((step) => step.id === id) ?? null;
}

export function firstStep(steps: readonly Step[], parentId: string | null = null, branch: "yes" | "no" | null = null): Step | null {
  return steps.find((step) => step.parentId === parentId && step.branch === branch) ?? null;
}

/** What runs after `step`: the next one of its way, else what follows the "if" it is in. */
export function stepAfter(steps: readonly Step[], step: Step): Step | null {
  const next = steps.slice(steps.indexOf(step) + 1).find((other) => sameWay(other, step));
  if (next) return next;
  const parent = findStep(steps, step.parentId);
  return parent ? stepAfter(steps, parent) : null;
}

/** Where an "if" goes: into its way, or past it when that way is empty. */
export function stepOfBranch(steps: readonly Step[], step: Step, branch: "yes" | "no"): Step | null {
  return firstStep(steps, step.id, branch) ?? stepAfter(steps, step);
}

/** Whether nothing can come after this way: it stops, or both ways of its last "if" do. */
function wayEnds(steps: readonly Step[], parentId: string | null, branch: "yes" | "no" | null): boolean {
  return steps.some((step) => step.parentId === parentId && step.branch === branch && stepEnds(steps, step));
}
const stepEnds = (steps: readonly Step[], step: Step): boolean =>
  step.type === "stop" || (step.type === "if" && wayEnds(steps, step.id, "yes") && wayEnds(steps, step.id, "no"));

/** The steps that have run for certain when `step` does: before it in its way, and before each "if" it is in. */
export function stepsBefore(steps: readonly Step[], step: Step): Step[] {
  const own = steps.slice(0, steps.indexOf(step)).filter((other) => sameWay(other, step));
  const parent = findStep(steps, step.parentId);
  return parent ? [...stepsBefore(steps, parent), ...own] : own;
}

/** A step nothing leads to, because every way before it stops. */
export const isUnreachable = (steps: readonly Step[], step: Step): boolean =>
  stepsBefore(steps, step).some((before) => stepEnds(steps, before));

// ─── Dates ───────────────────────────────────────────────────────────────────

/** Whole days from `from` to `to`, both YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export const isDayCount = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= DAYS_MAX;

// ─── The facts ───────────────────────────────────────────────────────────────

export type Named<T extends string = string> = { id: T; name: string };

/** What a run is about, as conditions and texts see it (subject.ts). */
export type Facts = {
  /** By the names in `SUBJECTS`; empty when it has none. */
  texts: Record<string, string>;
  choices: Partial<Record<ChoiceField, readonly Named[]>>;
  dueDate: string | null;
  /** 0 when it is not late, has no due date, or is closed or paid. */
  daysLate: number;
  /** The percent a retainer used, or the minutes somebody tracked; what period or day that is of. */
  level: { value: number; of: string } | null;
  /** The org's calendar day. */
  today: string;
  /** Null outside a run (the trigger's own conditions). */
  unchanged: boolean | null;
};

const CHOICE_LABELS: Record<ChoiceField, string> = {
  status: "Status",
  category: "Status category",
  priority: "Priority",
  project: "Project",
  client: "Client",
  assignee: "Assignee",
  label: "Label",
};
const FILLED_LABELS = { project: "a project", client: "a client", assignee: "an assignee", dueDate: "a due date", doneTasks: "tasks done in the last 7 days" } as const;

/** One condition, and what a person reads about it in the run. */
export function checkCondition(condition: Condition, facts: Facts): Checked {
  switch (condition.kind) {
    case "choice": {
      const has = facts.choices[condition.field] ?? [];
      const isIn = has.some(({ id }) => condition.values.includes(id));
      return { ok: condition.op === "in" ? isIn : !isIn, text: `${CHOICE_LABELS[condition.field]} is ${has.map(({ name }) => name).join(", ") || "empty"}` };
    }
    case "filled": {
      const { field } = condition;
      const has = field === "dueDate" ? facts.dueDate !== null : field === "doneTasks" ? Boolean(facts.texts.doneTasks) : (facts.choices[field]?.length ?? 0) > 0;
      return { ok: has === condition.filled, text: `It has ${has ? FILLED_LABELS[field] : `no ${FILLED_LABELS[field].replace(/^an? /, "")}`}` };
    }
    case "title": {
      const ok = (facts.texts.title ?? "").toLowerCase().includes(condition.contains.toLowerCase());
      return { ok, text: `The title ${ok ? "contains" : "does not contain"} “${condition.contains}”` };
    }
    case "daysLate":
      return {
        ok: condition.op === "moreThan" ? facts.daysLate > condition.days : facts.daysLate < condition.days,
        text: facts.daysLate === 0 ? "It is not late" : `It is ${plural(facts.daysLate, "day")} late`,
      };
    case "dueWithin": {
      const left = facts.dueDate === null ? null : daysBetween(facts.today, facts.dueDate);
      return { ok: left !== null && left >= 0 && left <= condition.days, text: facts.dueDate === null ? "It has no due date" : `It is due on ${formatShortDate(facts.dueDate)}` };
    }
    case "request": {
      const value = facts.texts[condition.field] ?? "";
      const same = value.toLowerCase() === condition.value.trim().toLowerCase();
      const ok = { is: same, isNot: !same, contains: value.toLowerCase().includes(condition.value.trim().toLowerCase()), filled: value !== "" }[condition.op];
      return { ok, text: `${condition.field.slice(REQUEST_PREFIX.length)} is ${value ? `“${value.length > 100 ? `${value.slice(0, 100)}…` : value}”` : "empty"}` };
    }
    case "unchanged":
      return { ok: facts.unchanged === true, text: facts.unchanged === true ? "Nothing has changed since it started" : "Something has changed since it started" };
  }
}

/** No conditions at all = true. */
export function checkConditions({ join, items }: Conditions, facts: Facts): { ok: boolean; checks: Checked[] } {
  const checks = items.map((item) => checkCondition(item, facts));
  const ok = checks.length === 0 || (join === "any" ? checks.some((c) => c.ok) : checks.every((c) => c.ok));
  return { ok, checks };
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

// ─── Texts with fields ───────────────────────────────────────────────────────

/** `{{title}}`, or `{{client|no client}}` with the words for when it is empty. */
export const TEXT_FIELD = /\{\{\s*([A-Za-z0-9._-]+)\s*(?:\|([^}]*))?\}\}/g;

/** What each kind of step leaves behind, and what a person calls it. */
export const STEP_OUTPUTS: Partial<Record<StepType, Record<string, string>>> = {
  createTask: { title: "New task title", key: "New task number", link: "Link to the new task" },
};
export const outputKey = (stepId: string, name: string): string => `step.${stepId}.${name}`;

/** What a person calls a field; null for one that nothing gives a value to. */
export function fieldLabel(key: string, { trigger, steps }: Definition): string | null {
  const [, stepId, name] = key.split(".");
  if (key.startsWith("step.")) {
    const step = findStep(steps, stepId ?? null);
    return (step && name && STEP_OUTPUTS[step.type]?.[name]) || null;
  }
  // Before one is chosen the steps are written for a task, the most common start.
  const kind = trigger ? subjectKindOf(trigger) : "task";
  if (kind === "request") return key.startsWith(REQUEST_PREFIX) && key.length > REQUEST_PREFIX.length ? key.slice(REQUEST_PREFIX.length) : null;
  return Object.hasOwn(SUBJECTS[kind].fields, key) ? SUBJECTS[kind].fields[key] : null;
}

/** The fields that lead into the app, where a client cannot go. */
export function appLinksIn(text: string): string[] {
  return [...text.matchAll(TEXT_FIELD)].map((m) => m[1]).filter((key) => key === "link" || key.endsWith(".link"));
}

const fieldValue = (key: string, facts: Facts, outputs: readonly Output[]): string =>
  (Object.hasOwn(facts.texts, key) ? facts.texts[key] : outputs.find((o) => o.key === key)?.value) ?? "";

/** Fills a text in one pass, so a title that looks like a field stays what it is. */
export function fillText(text: string, facts: Facts, outputs: readonly Output[]): string {
  return text.replace(TEXT_FIELD, (_, key: string, fallback: string | undefined) => fieldValue(key, facts, outputs) || fallback || "");
}

/** The fields that leave a hole in a text: empty here, with no words for that case. */
export function emptyFields(text: string, facts: Facts, outputs: readonly Output[]): string[] {
  return [...text.matchAll(TEXT_FIELD)].filter(([, key, fallback]) => !fallback?.trim() && !fieldValue(key, facts, outputs)).map(([, key]) => key);
}

/** The fields of a text that would have no value at `step`. */
export function unknownFields(text: string, definition: Definition, step: Step): string[] {
  const made = new Set(stepsBefore(definition.steps, step).map(({ id }) => id));
  return [...text.matchAll(TEXT_FIELD)].map((m) => m[1]).filter((key) => fieldLabel(key, definition) === null || (key.startsWith("step.") && !made.has(key.split(".")[1])));
}

// ─── When it starts ──────────────────────────────────────────────────────────

export function inTargets(targets: readonly StatusTarget[], statusId: Id<"statuses">, category: TaskCategory): boolean {
  return targets.some((t) => (t.kind === "status" ? t.statusId === statusId : t.category === category));
}

/** Where "any open status" looks: Backlog waits by its nature. */
export const STAYS_ANYWHERE: readonly StatusTarget[] = [
  { kind: "category", category: "unstarted" },
  { kind: "category", category: "started" },
];
const LATE_ANYWHERE: readonly StatusTarget[] = [{ kind: "category", category: "backlog" }, ...STAYS_ANYWHERE];

/** The statuses whose tasks the morning check reads. */
export function dailyTargets(trigger: Extract<Trigger, { type: "task.stays" | "task.late" }>): readonly StatusTarget[] {
  if (trigger.type === "task.late") return LATE_ANYWHERE;
  return trigger.in.length > 0 ? trigger.in : STAYS_ANYWHERE;
}

/** `daysPast`: how long it has held already. */
export type DailyMatch = { daysPast: number; episode: string };

/** Whether a retainer used this much, or somebody tracked too little. Once for each period or day. */
export function levelMatch(trigger: Extract<Trigger, { type: "retainer.used" | "time.missing" }>, level: Facts["level"]): DailyMatch | null {
  if (!level) return null;
  const holds = trigger.type === "retainer.used" ? level.value >= trigger.percent : level.value < trigger.hours * 60;
  return holds ? { daysPast: 0, episode: `${trigger.type}:${level.of}` } : null;
}

/** Whether a set time comes up at this hour of this day. */
export function isClockTime(trigger: Extract<Trigger, { type: "clock" }>, day: string, hour: number): boolean {
  if (trigger.hour !== hour) return false;
  const date = new Date(`${day}T00:00:00Z`);
  if (trigger.every === "week") return trigger.weekdays.includes(date.getUTCDay());
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return date.getUTCDate() === Math.min(trigger.monthDay, lastDay);
}

/**
 * Whether a trigger that counts days holds today. `since` is the day it began
 * to hold; `episode` names this one time it got stuck or late, so that moving
 * the task or its due date counts as a new one.
 */
export function lastingMatch(trigger: LastingTrigger, record: { statusSince: string; statusChangedAt: number; dueDate: string | undefined }, today: string): DailyMatch | null {
  const start = trigger.type === "task.stays" ? record.statusSince : record.dueDate;
  if (start === undefined) return null;
  const daysPast = daysBetween(start, today) - trigger.days;
  if (daysPast < 0) return null;
  return { daysPast, episode: trigger.type === "task.stays" ? `stays:${record.statusChangedAt}` : `late:${start}` };
}

/**
 * The key of the run a daily trigger starts today, or null when this record
 * had its run. One key starts one run, so checking twice a day is harmless.
 */
export function dailyEventKey(
  repeat: Repeat,
  episode: string,
  last: { eventKey: string; day: string } | null,
  today: string,
): string | null {
  if (!last) return episode;
  if (repeat.mode === "once") return null;
  const sameEpisode = last.eventKey === episode || last.eventKey.startsWith(`${episode}@`);
  if (!sameEpisode) return episode;
  if (repeat.mode === "every" || daysBetween(last.day, today) < repeat.days) return null;
  return `${episode}@${today}`;
}
