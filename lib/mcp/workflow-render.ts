import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { REQUEST_PREFIX, SUBJECTS, type SubjectKind } from "@/convex/workflows/model";
import { oneLine } from "./markdown-text";
import { formatTimestamp, linkText, userContent, type RenderContext } from "./render";

/** Workflows as markdown, and how an agent writes one (convex/workflows/plain.ts). */

type ListData = FunctionReturnType<typeof api.mcp.workflows.list>;
type WorkflowData = FunctionReturnType<typeof api.mcp.workflows.get>;
type TestData = FunctionReturnType<typeof api.mcp.workflows.test>;
type ControlData = FunctionReturnType<typeof api.mcp.workflows.control>;
type SaveData = FunctionReturnType<typeof api.mcp.workflows.save>;

const link = (ctx: RenderContext, { id, name }: { id: string; name: string }): string => `[${linkText(name)}](${ctx.appOrigin}/workflows/${id})`;
const PUBLISHING = "control_workflow publishes it; then it acts on real work, so publish what the user asked for and tested.";

const STARTS: Record<SubjectKind, string> = {
  task: "task.*",
  invoice: "invoice.*",
  project: "retainer.used",
  client: "client.created, and clock with each client",
  member: "time.missing",
  moment: "clock",
  request: "request",
};

const CONDITION: Record<(typeof SUBJECTS)[SubjectKind]["others"][number], string> = {
  title: '{"titleContains": "x"}',
  daysLate: '{"daysLate": {"moreThan" or "lessThan": 7}}',
  dueWithin: '{"dueWithin": 2}',
  unchanged: '{"unchanged": true} (steps only: nobody acted since it started)',
  request: '{"request": "plan", "is" or "isNot" or "contains": "x"} or {"request": "plan", "filled": true}',
};

/** Both lists come from the engine's own, so that the guide cannot fall behind it. */
const conditionLines = Object.entries(SUBJECTS).map(([kind, { choices, filled, others }]) => {
  const forms = [
    choices.length > 0 && `{"field": "${choices.join("|")}", "in" or "notIn": [names]}`,
    filled.length > 0 && `{"field": "${filled.join("|")}", "filled": true or false}`,
    ...others.map((other) => CONDITION[other]),
  ].filter(Boolean);
  return `  - ${STARTS[kind as SubjectKind]}: ${forms.join(", ") || "none"}`;
});
const fieldLines = Object.entries(SUBJECTS).map(([kind, { fields }]) => {
  const names = kind === "request" ? `{{${REQUEST_PREFIX}customer.name}}: any field of the JSON it gets` : Object.keys(fields).map((field) => `{{${field}}}`).join(" ");
  return `  - ${STARTS[kind as SubjectKind]}: ${names}`;
});

const GUIDE = [
  "### Writing one with save_workflow",
  "- trigger, one of:",
  '  - {"type": "task.status", "to": ["In review", "category:completed"]}, {"type": "task.created"}, {"type": "task.priority", "to": ["urgent"]}',
  '  - {"type": "task.stays", "in": ["In review"], "days": 3} (without in: any open status), {"type": "task.late", "days": 1}',
  '  - {"type": "invoice.late", "days": 3}, {"type": "invoice.paid"}, {"type": "retainer.used", "percent": 80}, {"type": "client.created"}, {"type": "time.missing", "hours": 1}',
  '  - {"type": "clock", "weekdays": ["friday"], "hour": 15, "each": "client"} (each: once by default; monthDay instead of weekdays), {"type": "request"} (another app calls it)',
  '  - any of them may have conditions, match "any" (default all), subtasks true, repeat "once" (the first time only; task.*, invoice.late) or {"afterDays": 7} (task.stays, task.late, invoice.late)',
  "- steps, in order:",
  '  - {"type": "inbox", "to", "text"}, {"type": "email", "to", "subject", "text"}, {"type": "slack", "channel": "#general" or "to", "text"}, {"type": "comment", "text"}, {"type": "today", "to"}',
  '  - {"type": "createTask", "title", "assignee", "dueInDays", "sameProject", "today"}, {"type": "changeTask", "status" or "priority" or "assignee"}',
  '  - {"type": "wait", "days" or "hours"}, {"type": "onlyIf", "conditions"} (else it ends), {"type": "if", "conditions", "yes": [steps], "no": [steps]}, {"type": "stop"}',
  '- to: "assignees", "owner" or a member email; for an email also "client" (the client\'s main contact, not the project\'s) and "client billing". In a draft you change, each email to a client waits for its own OK by an admin in the app; no tool gives it. Only a person can choose a Slack channel that another company reads.',
  "- conditions, by trigger:",
  ...conditionLines,
  "- texts may use {{field}} or {{field|words when it is empty}}. By trigger:",
  ...fieldLines,
  '  - of a createTask step with "id": "s1": {{step.s1.title}} {{step.s1.key}} {{step.s1.link}}',
  "- owner (save_workflow): an admin's email. Steps are done in the owner's name; a new one is the user's.",
  "- A request trigger gets its address in the app, where a person copies it: it is a secret.",
  '- An assignee of createTask or changeTask may be a coworker agent, which then does the task: {"type": "createTask", "title": "Write the monthly report for {{client}}", "assignee": "its email"}.',
  "- A step keeps its id when you send it back.",
  '- Example: {"trigger": {"type": "task.stays", "in": ["category:started"], "days": 3}, "steps": [{"type": "if", "conditions": [{"field": "priority", "in": ["urgent"]}], "yes": [{"type": "slack", "channel": "#team", "text": "{{key}} waits: {{link}}"}], "no": [{"type": "inbox", "to": "assignees", "text": "{{title}} has been in {{status}} for {{daysInStatus}} days"}]}]}',
  "- comment, today and changeTask need a task trigger. An email to a client cannot have a link into the app.",
].join("\n");

export function renderWorkflows({ workflows, timezone, connections }: ListData, ctx: RenderContext): string {
  const lines = workflows.map((workflow) => `- ${[link(ctx, workflow), workflow.state, workflow.trigger ?? "no trigger yet", workflow.lastRun && `last run ${workflow.lastRun}`, `made ${formatTimestamp(workflow.createdAt, timezone)}`, `ref workflow:${workflow.id}`].filter(Boolean).join(" · ")}`);
  const cannotSend = Object.values(connections).filter((problem) => problem !== null);
  return [`## Workflows · ${workflows.length}`, ...(lines.length > 0 ? lines : ["None yet."]), ...cannotSend.map((problem) => `- ${problem} (a person does that).`), "", GUIDE, `- Then test_workflow on a real record, and give the person the link. ${PUBLISHING}`].join("\n");
}

const problemLines = (problems: readonly string[]): string[] => (problems.length > 0 ? ["- Still needed before it can go live:", ...problems.map((problem) => `  - ${oneLine(problem)}`)] : ["- Nothing is missing."]);

export function renderWorkflow(data: WorkflowData, ctx: RenderContext): string {
  return [
    `## Workflow ${link(ctx, data)}`,
    `- State: ${data.state}${data.state !== "draft" && data.hasChanges ? ", with a draft that is not published" : ""}`,
    `- Owner: ${oneLine(data.owner.name)} (${data.owner.isYou ? "you" : "not you"})`,
    `- Made: ${formatTimestamp(data.createdAt, data.timezone)}`,
    `- Revision: ${data.revision} (expectedRevision for save_workflow and publish)`,
    ...problemLines(data.problems),
    "",
    data.live === null ? "### Workflow" : "### Draft",
    userContent(data.workflow),
    ...(data.live === null ? [] : ["### Published, what runs now", userContent(data.live)]),
    ...runLines(data),
  ].join("\n");
}

function runLines({ runs, lastSteps, timezone }: WorkflowData): string[] {
  if (runs.length === 0) return [];
  const lines = runs.map(({ id, key, title, isGone, status, note, startedAt }) => [formatTimestamp(startedAt, timezone), status, oneLine(`${key} ${title}`), isGone && "deleted since", note && oneLine(note), `run ${id}`].filter(Boolean).join(" · "));
  return ["### Last runs, newest first", userContent(lines.join("\n")), "### Steps of the newest", userContent(lastSteps.map(({ stepId, type, status, summary }) => `${stepId} ${type} · ${status} · ${oneLine(summary)}`).join("\n") || "None yet.")];
}

/** What each step would do, in order, with the words it would send. */
export function renderTestWorkflow(data: TestData, ctx: RenderContext): string {
  const { start, steps } = data;
  const checks = (list: readonly { ok: boolean; text: string }[] = []): string[] => list.map(({ ok, text }) => `  - ${ok ? "yes" : "no"}: ${text}`);
  const tested = steps.flatMap(({ stepId, status, summary, subject, text, checks: found, empty }) => [
    `${stepId} · ${status} · ${summary}`,
    ...checks(found),
    ...(subject ? [`  Subject: ${subject}`] : []),
    ...(text ? text.split("\n").map((line) => `  > ${line}`) : []),
    ...(empty?.length ? [`  Empty here: ${empty.join(", ")}`] : []),
  ]);
  return [
    `## Test of ${link(ctx, data)}${data.on ? ` on ${oneLine(data.on)}` : ""}: nothing was written or sent`,
    `- ${start === null ? "It has no trigger yet." : start.ok ? "It would start." : "It would not start for this one; the steps are shown as if it did."}`,
    ...problemLines(data.problems),
    userContent([...(start?.checks.length ? ["Start", ...checks(start.checks)] : []), ...tested].join("\n") || "No steps."),
  ].join("\n");
}

export function renderSaveWorkflow(data: SaveData, ctx: RenderContext): string {
  return [
    `## ${data.action === "created" ? "Created a draft" : "Saved the draft"}${data.replayed ? " (already done by the first call with this key)" : ""}`,
    `- ${link(ctx, data)} · ref workflow:${data.id} · revision ${data.revision}`,
    ...(data.slackProblem ? [`- Its Slack channel is still open: ${oneLine(data.slackProblem)}`] : []),
    ...problemLines(data.problems),
    ...(data.asksAgain ? ["- Its emails to a client went without an OK. After this change they wait for one again; a person can switch that off."] : []),
    `- ${data.isRenamed ? "The new name counts at once. " : ""}${data.isOn ? "The published version goes on running unchanged until you publish. " : ""}${PUBLISHING}`,
  ].join("\n");
}

const DONE: Record<ControlData["action"], string> = {
  publish: "Published",
  turn_on: "Turned on",
  turn_off: "Turned off",
  delete: "Deleted, with its runs",
  retry_run: "The run goes on from the step it got stuck at",
  stop_run: "Ended the run",
};

type Matches = FunctionReturnType<typeof api.mcp.workflows.matches>;

/** `matches`: what the trigger already holds for, when that could be counted. */
export function renderControlWorkflow(data: ControlData, ctx: RenderContext, matches: Matches = null): string {
  const { action, isOn, overlaps, onlyNew, asking, asks } = data;
  const isDeleted = action === "delete";
  const existing = matches ? `${matches.count}${matches.isCapped ? "+" : ""} (before conditions)` : "some";
  return [
    `## ${DONE[action]}${data.replayed ? " (already done by the first call with this key)" : ""}`,
    isDeleted ? `- ${oneLine(data.name)}` : `- ${link(ctx, data)} · ${isOn ? "on" : "off"} · ref workflow:${data.id}`,
    ...(asks ? ["- Each email to a client waits for its own OK by an admin in the app; no tool gives it."] : []),
    ...(onlyNew && matches?.count !== 0 ? [`- It starts only for what gets there from now on. Its trigger may already hold for ${existing}; to start for those too, publish again with includeExisting.`] : []),
    ...(overlaps.length > 0 ? [`- These also email the client about the same thing, so the client may get two: ${overlaps.map(oneLine).join(", ")}. Tell the user.`] : []),
    ...(asking > 0 ? [`- ${asking} of its emails waited for an OK. ${isDeleted ? "They will not be sent." : "They cannot be sent until it is on again."} Tell the user.`] : []),
    ...(action === "turn_off" ? ["- Open runs stop before their next step until it is on again."] : []),
  ].join("\n");
}
