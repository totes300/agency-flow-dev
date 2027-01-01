import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { McpAuthContext } from "./mcpAuth";
import type { McpWriteResult } from "./mcpWriteResults";
import { docReader, loadDocOrNull } from "../docs/access";
import { sitemapProject } from "../sitemap/read";
import { loadTaskForReadOrNull } from "../tasks/access";
import { resolveTaskRef } from "../tasks/lookup";

/**
 * A stored answer is only as good as the caller's access today: between a call
 * and its repeat they can be taken off a project or a task, or stop being an
 * admin. So what an answer names is written down with it, while it is sure,
 * and all of it is asked for again before the answer is told a second time.
 * What is gone counts as closed: nobody can say any more who may read it.
 */
export type AnswerNames = NonNullable<Doc<"mcpIdempotency">["names"]>;

const CLOSED = "This call was saved before, but its answer is not repeated: something it names may be gone or no longer open to you. Nothing was saved again.";

/** What an answer names that not everybody in the workspace may open. Tasks by key or id. */
type Named = {
  tasks?: readonly string[];
  /** Of the caller's own time, plan and inbox: a person knows these, a coworker agent only those it may open. */
  ownTasks?: readonly string[];
  docs?: readonly Id<"docs">[];
  /** Drawn by the project's team. */
  project?: Id<"projects">;
  /** The tool asks itself what may be told again. */
  asksItself?: boolean;
};

/** No default: a new tool must say here what its answer names. */
function namedBy(result: McpWriteResult): Named {
  switch (result.tool) {
    case "save_tasks":
      return { tasks: [...result.items, ...(result.parents ?? []).flatMap((parent) => [parent, ...(parent.next ? [parent.next] : [])])].map(({ identifier }) => identifier) };
    case "save_today":
      return { tasks: result.items.map(({ identifier }) => identifier) };
    case "save_comments":
      return { tasks: result.items.flatMap(({ docId, task }) => (docId ? [] : task)), docs: result.items.flatMap(({ docId }) => docId ?? []) };
    case "save_docs":
      return { docs: result.items.map(({ docId }) => docId) };
    case "save_emails":
      return { docs: [result.thread.docId], tasks: [...result.tasks.map(({ id }) => id), ...(result.alreadyOn?.tasks ?? []).map(({ key }) => key)] };
    case "save_sitemap":
      return { project: result.project.id, tasks: (result.tasks?.created ?? []).map(({ identifier }) => identifier) };
    case "attach_file":
      return { tasks: [result.target.task] };
    case "delete":
    case "mark_read": {
      const isOwn = ({ type }: { type: string }) => type === "notification" || type === "time_entry" || type === "plan_segment";
      const tasksOf = (own: boolean) => result.items.flatMap((item) => (isOwn(item) === own ? (item.taskId ?? []) : []));
      return { tasks: tasksOf(false), ownTasks: tasksOf(true), docs: result.items.flatMap(({ docId }) => docId ?? []) };
    }
    case "save_time_entries":
      return { ownTasks: result.items.flatMap(({ task }) => task ?? []) };
    case "save_plan":
      return { ownTasks: result.items.flatMap(({ task }) => task?.identifier ?? []) };
    case "timer":
      return { ownTasks: result.task ? [result.task.identifier] : [] };
    // `maskTimeOffResult` and `replayed`.
    case "save_time_off":
    case "update_run":
      return { asksItself: true };
    // Only an admin's, or only the caller's own.
    case "save_clients":
    case "save_projects":
    case "save_workflow":
    case "control_workflow":
    case "invite_members":
    case "save_daily_notes":
    case "create_upload":
      return {};
  }
}

/**
 * What is kept beside an answer. What an admin was told can name anything of
 * the workspace, other people's time too, so only an admin hears it again; an
 * admin may open every task, but not every page. Undefined when a task cannot
 * be found: then the answer is told once.
 */
export async function namesOf(ctx: MutationCtx, auth: McpAuthContext, result: McpWriteResult): Promise<AnswerNames | undefined> {
  const { tasks = [], ownTasks = [], docs = [], project, asksItself = false } = namedBy(result);
  const asAdmin = auth.isAdmin && !asksItself;
  const refs = asAdmin ? [] : [...new Set([...tasks, ...(auth.agent ? ownTasks : [])])];
  const ids = await Promise.all(refs.map((ref) => resolveTaskRef(ctx, auth.orgId, ref)));
  if (ids.includes(null)) return undefined;
  return { asAdmin, tasks: ids.flatMap((id) => id ?? []), docs: [...new Set(docs)], project };
}

/** `names`: undefined also for what was saved before they were kept. */
export async function assertStillOpen(ctx: MutationCtx, auth: McpAuthContext, names: AnswerNames | undefined): Promise<void> {
  const isOpen = async (): Promise<boolean> => {
    if (!names || (names.asAdmin && !auth.isAdmin)) return false;
    if (names.project && !(await sitemapProject(ctx, auth, names.project))) return false;
    for (const id of names.tasks) if (!(await loadTaskForReadOrNull(ctx, id, auth))) return false;
    const reader = docReader(ctx, auth);
    for (const id of names.docs) if (!(await loadDocOrNull(ctx, auth, id, reader))) return false;
    return true;
  };
  if (!(await isOpen())) throw new ConvexError(CLOSED);
}
