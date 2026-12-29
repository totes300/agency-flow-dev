import type { Condition, Conditions, Definition, StatusTarget, Step } from "@/convex/workflows/model"
import { PRIORITY } from "@/convex/tasks/model"
import type { WorkspaceRefs } from "@/lib/workflows/names"
import { newStepId } from "@/lib/workflows/steps"

type Statuses = Pick<WorkspaceRefs["statuses"][number], "_id" | "name" | "category" | "archived">[]

export type WorkflowTemplate = {
  id: string
  name: string
  description: string
  /** Statuses are the workspace's own, so a template looks for the ones it needs. */
  make: (statuses: Statuses) => Definition
}

/** What an empty one is called until somebody names it. */
export const NEW_WORKFLOW_NAME = "New workflow"

const all = (...items: Condition[]): Conditions => ({ join: "all", items })
const START = { scope: all(), subtasks: false }
const HAS_ASSIGNEE: Condition = { kind: "filled", field: "assignee", filled: true }

type NewStep = Step extends infer S ? (S extends Step ? Omit<S, "id" | "parentId" | "branch"> : never) : never
const inARow = (...steps: NewStep[]): Step[] => steps.map((step) => ({ ...step, id: newStepId(), parentId: null, branch: null }))

/** The review statuses by their name; a workspace that has none starts from any started status. */
function reviewTargets(statuses: Statuses): StatusTarget[] {
  const reviews = statuses.filter((status) => status.category === "started" && !status.archived && /review/i.test(status.name))
  return reviews.length > 0 ? reviews.map(({ _id }) => ({ kind: "status", statusId: _id })) : [{ kind: "category", category: "started" }]
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: "review",
    name: "Review is stuck",
    description: "A task sits in review for 2 days: it goes on the assignee’s Today, with a message.",
    make: (statuses) => ({
      trigger: { type: "task.stays", in: reviewTargets(statuses), days: 2, scope: all(HAS_ASSIGNEE), subtasks: false, repeat: { mode: "every" } },
      steps: inARow(
        { type: "today", to: { kind: "assignees" } },
        { type: "inbox", to: { kind: "assignees" }, text: "{{key}} {{title}} has been in {{status}} for {{daysInStatus}} days. I put it on your Today list." },
      ),
    }),
  },
  {
    id: "urgent",
    name: "Urgent task arrives",
    description: "You hear at once, and the task lands on the assignee’s Today.",
    make: () => ({
      trigger: {
        type: "task.priority",
        to: [PRIORITY.urgent],
        scope: all(),
        subtasks: false,
        repeat: { mode: "every" },
      },
      steps: inARow(
        { type: "inbox", to: { kind: "owner" }, text: "Urgent for {{client|no client}}: {{key}} {{title}}. {{assignee|Nobody}} has it." },
        { type: "onlyIf", conditions: all(HAS_ASSIGNEE) },
        { type: "today", to: { kind: "assignees" } },
      ),
    }),
  },
  {
    id: "urgentSlack",
    name: "Urgent task goes to Slack",
    description: "The team’s channel hears at once who has it, with a link.",
    make: () => ({
      trigger: { type: "task.priority", to: [PRIORITY.urgent], scope: all(), subtasks: false, repeat: { mode: "every" } },
      // Everybody picks a channel of their own workspace.
      steps: inARow({ type: "slack", to: null, text: "Urgent for {{client|no client}}: {{key}} {{title}}. {{assignee|Nobody}} has it.\n{{link}}" }),
    }),
  },
  {
    id: "clientDone",
    name: "Client hears when it is done",
    description: "A task of a client gets done: an email to their main contact is written, and waits for your OK.",
    make: () => ({
      trigger: {
        type: "task.status",
        to: [{ kind: "category", category: "completed" }],
        scope: all({ kind: "filled", field: "client", filled: true }),
        subtasks: false,
        repeat: { mode: "once" },
      },
      steps: inARow({
        type: "email",
        to: { kind: "clientContact" },
        subject: "Done: {{title}}",
        text: "Hi {{contact|there}},\n\n“{{title}}” is done. If you have a question about it, just reply to this email.\n\nThank you!",
        ask: true,
      }),
    }),
  },
  {
    id: "late",
    name: "Late task",
    description: "The assignee hears first. If nothing changes in two days, you do too.",
    make: () => ({
      trigger: { type: "task.late", days: 1, scope: all(HAS_ASSIGNEE), subtasks: false, repeat: { mode: "every" } },
      steps: inARow(
        { type: "inbox", to: { kind: "assignees" }, text: "{{key}} {{title}} was due on {{due}}. New date, or done?" },
        { type: "wait", amount: 2, unit: "days" },
        { type: "onlyIf", conditions: all({ kind: "unchanged" }) },
        { type: "inbox", to: { kind: "owner" }, text: "{{key}} {{title}} is still late. {{assignee|Nobody}} is on it." },
      ),
    }),
  },
  {
    id: "invoiceLate",
    name: "Late invoice reminder",
    description: "An invoice is 3 days late: a friendly reminder waits for your OK. Still not paid a week later, you hear about it.",
    make: () => ({
      trigger: { type: "invoice.late", days: 3, ...START, repeat: { mode: "every" } },
      steps: inARow(
        {
          type: "email",
          to: { kind: "clientBilling" },
          subject: "Reminder: invoice {{number}}",
          text: "Hi {{contact|there}},\n\nOur invoice {{number}} for {{amount}} was due on {{due}}. Could you check whether it has been paid?\n\nIf it has, please ignore this email. If something is not right with it, just reply.\n\nThank you!",
          ask: true,
        },
        { type: "wait", amount: 7, unit: "days" },
        { type: "onlyIf", conditions: all({ kind: "unchanged" }) },
        { type: "inbox", to: { kind: "owner" }, text: "{{number}} of {{client}} is still not paid: {{amount}}, {{daysLate}} days late. Time to call them?" },
      ),
    }),
  },
  {
    id: "retainer",
    name: "Retainer almost used",
    description: "80% of the hours of a period are gone: you hear about it while there is time to talk to the client.",
    make: () => ({
      trigger: { type: "retainer.used", percent: 80, ...START, repeat: { mode: "every" } },
      steps: inARow({ type: "inbox", to: { kind: "owner" }, text: "{{project}} ({{client}}) has used {{percent}} of its hours: {{used}} of {{included}}, {{left}} left." }),
    }),
  },
  {
    id: "weekly",
    name: "Weekly update to clients",
    description: "On Friday afternoon each client gets a list of what was done for them, after your OK. Quiet clients get nothing.",
    make: () => ({
      trigger: {
        type: "clock",
        every: "week",
        weekdays: [5],
        monthDay: 1,
        hour: 15,
        each: "client",
        ...START,
        scope: all({ kind: "filled", field: "doneTasks", filled: true }),
        repeat: { mode: "every" },
      },
      steps: inARow({
        type: "email",
        to: { kind: "clientContact" },
        subject: "What we did for you this week",
        text: "Hi {{contact|there}},\n\nHere is what we finished for you this week:\n\n{{doneTasks}}\n\nIf you have a question about any of it, just reply to this email.\n\nHave a nice weekend!",
        ask: true,
      }),
    }),
  },
  {
    id: "timeMissing",
    name: "Missing time",
    description: "Somebody tracked less than an hour on the last weekday: they get a reminder in the morning.",
    make: () => ({
      trigger: { type: "time.missing", hours: 1, ...START, repeat: { mode: "every" } },
      steps: inARow({ type: "inbox", to: { kind: "assignees" }, text: "You tracked {{tracked}} on {{day}}. Is something missing?" }),
    }),
  },
  {
    id: "welcome",
    name: "Welcome a new client",
    description: "A client is added: the first two tasks are there for you, with due dates.",
    make: () => ({
      trigger: { type: "client.created", ...START, repeat: { mode: "every" } },
      steps: inARow(
        { type: "createTask", title: "Plan a kickoff call with {{client}}", assignee: { kind: "owner" }, dueInDays: 2, sameProject: false, onToday: true },
        { type: "createTask", title: "Set up the first project of {{client}}", assignee: { kind: "owner" }, dueInDays: 5, sameProject: false, onToday: false },
      ),
    }),
  },
]
