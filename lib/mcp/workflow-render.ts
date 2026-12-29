import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { REQUEST_PREFIX, SUBJECTS } from "@/convex/workflows/model";
import { oneLine } from "./markdown-text";
import { linkText, userContent, type RenderContext } from "./render";

/** Workflows as markdown, and how an agent writes one (convex/workflows/plain.ts). */

type ListData = FunctionReturnType<typeof api.mcp.workflows.list>;
type WorkflowData = FunctionReturnType<typeof api.mcp.workflows.get>;
type SaveData = FunctionReturnType<typeof api.mcp.workflows.save>;

const link = (ctx: RenderContext, { id, name }: { id: string; name: string }): string => `[${linkText(name)}](${ctx.appOrigin}/workflows/${id})`;
const ONLY_PEOPLE = "A person reviews and publishes it in the app; no tool does that.";

const STARTS: Record<keyof typeof SUBJECTS, string> = {
  task: "task.*",
  invoice: "invoice.*",
  project: "retainer.used",
  client: "client.created, and clock with each client",
  member: "time.missing",
  moment: "clock",
  request: "request",
};

/** The fields come from the engine's own list, so that this cannot fall behind it. */
const fieldLines = Object.entries(SUBJECTS).map(([kind, { fields }]) => {
  const names = kind === "request" ? `{{${REQUEST_PREFIX}customer.name}}: any field of the JSON it gets` : Object.keys(fields).map((field) => `{{${field}}}`).join(" ");
  return `  - ${STARTS[kind as keyof typeof SUBJECTS]}: ${names}`;
});

const GUIDE = [
  "### Writing one with save_workflow",
  "- trigger, one of:",
  '  - {"type": "task.status", "to": ["In review", "category:completed"]}, {"type": "task.created"}, {"type": "task.priority", "to": ["urgent"]}',
  '  - {"type": "task.stays", "in": ["In review"], "days": 3} (without in: any open status), {"type": "task.late", "days": 1}',
  '  - {"type": "invoice.late", "days": 3}, {"type": "invoice.paid"}, {"type": "retainer.used", "percent": 80}, {"type": "client.created"}, {"type": "time.missing", "hours": 1}',
  '  - {"type": "clock", "weekdays": ["friday"], "hour": 15, "each": "client"} (each: once by default; monthDay instead of weekdays), {"type": "request"} (another app calls it)',
  '  - any of them may have conditions, match "any" (default all), subtasks true, repeat "once" (the first time only) or {"afterDays": 7} (stays and late)',
  "- steps, in order:",
  '  - {"type": "inbox", "to", "text"}, {"type": "email", "to", "subject", "text"}, {"type": "slack", "to", "text"}, {"type": "comment", "text"}, {"type": "today", "to"}',
  '  - {"type": "createTask", "title", "assignee", "dueInDays", "sameProject", "today"}, {"type": "changeTask", "status" or "priority" or "assignee"}',
  '  - {"type": "wait", "days" or "hours"}, {"type": "onlyIf", "conditions"} (else it ends), {"type": "if", "conditions", "yes": [steps], "no": [steps]}, {"type": "stop"}',
  '- to: "assignees", "owner" or a member email; for an email also "client" (its main contact) and "client billing". An email to a client always waits for an admin\'s OK. A person chooses Slack channels: leave to out.',
  '- conditions: {"field": "status|category|priority|project|client|assignee|label", "in" or "notIn": [names]}, {"field": "project|client|assignee|dueDate|doneTasks", "filled": true}, {"titleContains": "x"}, {"daysLate": {"moreThan": 7}}, {"dueWithin": 2}, {"unchanged": true} (steps only: nobody acted since it started), {"request": "plan", "is|isNot|contains": "x"}',
  "- texts may use {{field}} or {{field|words when it is empty}}. By trigger:",
  ...fieldLines,
  '  - of a createTask step with "id": "s1": {{step.s1.title}} {{step.s1.key}} {{step.s1.link}}',
  "- comment, today and changeTask need a task trigger. An email to a client cannot have a link into the app.",
].join("\n");

export function renderWorkflows(data: ListData, ctx: RenderContext): string {
  const lines = data.map((workflow) => `- ${link(ctx, workflow)} · ${workflow.state} · ${workflow.trigger ?? "no trigger yet"} · ref workflow:${workflow.id}`);
  return [`## Workflows · ${data.length}`, ...(lines.length > 0 ? lines : ["None yet."]), "", GUIDE].join("\n");
}

const problemLines = (problems: readonly string[]): string[] => (problems.length > 0 ? ["- Still needed before it can go live:", ...problems.map((problem) => `  - ${oneLine(problem)}`)] : ["- Nothing is missing."]);

export function renderWorkflow(data: WorkflowData, ctx: RenderContext): string {
  return [
    `## Workflow ${link(ctx, data)}`,
    `- State: ${data.state}${data.state !== "draft" && data.hasChanges ? ", with a draft that is not published" : ""}`,
    `- Owner: ${oneLine(data.owner)}`,
    `- Revision: ${data.revision} (expectedRevision for save_workflow)`,
    ...problemLines(data.problems),
    "",
    userContent(data.workflow),
  ].join("\n");
}

export function renderSaveWorkflow(data: SaveData, ctx: RenderContext): string {
  return [
    `## ${data.action === "created" ? "Created a draft" : "Saved the draft"}${data.replayed ? " (already done by the first call with this key)" : ""}`,
    `- ${link(ctx, data)} · ref workflow:${data.id} · revision ${data.revision}`,
    ...problemLines(data.problems),
    `- ${data.isOn ? "The published version goes on running unchanged. " : ""}${ONLY_PEOPLE}`,
  ].join("\n");
}
