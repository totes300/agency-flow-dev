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
]
