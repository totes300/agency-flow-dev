import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { McpAuthContext } from "./mcpAuth";
import type { McpWriteResult } from "./mcpWriteResults";
import { docReader, loadDocOrNull } from "../docs/access";
import { sitemapProject } from "../sitemap/read";
import { agentTaskCheck, loadTaskForReadOrNull } from "../tasks/access";
import { resolveTaskRef } from "../tasks/lookup";

/**
 * A stored result is only as good as the caller's access today: between a call
 * and its replay they can be taken off a project or a task, or stop being an
 * admin. So before it is told again, everything it names is asked for anew,
 * by the rules the tool itself has on a first call. One that no longer exists
 * counts as closed, because nobody can say any more who may read it, except a
 * task for an admin, who may read every one.
 */

const CLOSED = "This call was saved before, but something it saved is gone or no longer open to you, so its answer is not repeated. Nothing was saved again.";

/** What a result names that not everybody in the workspace may open. */
type Named = {
  tasks?: readonly string[];
  docs?: readonly Id<"docs">[];
  /** The caller's own time and plan: a person knows the tasks of it, a coworker agent only those it may open. */
  ownTasks?: readonly string[];
  /** Drawn by the project's team. */
  project?: Id<"projects">;
  adminOnly?: boolean;
};

/** No default: a new tool must say here what its answer names. */
function namedBy(result: McpWriteResult): Named {
  switch (result.tool) {
    case "save_tasks":
      return { tasks: [...result.items, ...(result.parents ?? []).flatMap((parent) => [parent, ...(parent.next ? [parent.next] : [])])].map(({ identifier }) => identifier) };
    case "save_today":
      return { tasks: result.items.map(({ identifier }) => identifier), adminOnly: result.member !== undefined };
    case "save_comments":
      return { tasks: result.items.flatMap(({ docId, task }) => (docId ? [] : task)), docs: result.items.flatMap(({ docId }) => docId ?? []) };
    case "save_docs":
      return { docs: result.items.map(({ docId }) => docId) };
    case "save_emails":
      return { docs: [result.thread.docId], tasks: [...result.tasks, ...(result.alreadyOn?.tasks ?? [])].map(({ key }) => key) };
    case "save_sitemap":
      return { project: result.project.id, tasks: (result.tasks?.created ?? []).map(({ identifier }) => identifier) };
    case "attach_file":
      return { tasks: [result.target.task] };
    case "delete":
      return {
        tasks: result.items.flatMap(({ taskId }) => taskId ?? []),
        docs: result.items.flatMap(({ docId }) => docId ?? []),
        // Gone, and only an admin could have deleted them.
        adminOnly: result.items.some(({ type }) => type === "task" || type === "project" || type === "client"),
      };
    case "mark_read": {
      // An inbox row is the caller's own and keeps its task's name for a person, as in the app.
      const isOwn = ({ type }: { type: string }) => type === "notification";
      return {
        tasks: result.items.flatMap((item) => (isOwn(item) ? [] : (item.taskId ?? []))),
        ownTasks: result.items.flatMap((item) => (isOwn(item) ? (item.taskId ?? []) : [])),
        docs: result.items.flatMap(({ docId }) => docId ?? []),
      };
    }
    case "save_time_entries":
      return { ownTasks: result.items.flatMap(({ task }) => task ?? []) };
    case "save_plan":
      return { ownTasks: result.items.flatMap(({ task }) => task?.identifier ?? []) };
    case "timer":
      return { ownTasks: result.task ? [result.task.identifier] : [] };
    case "save_clients":
    case "save_projects":
    case "save_workflow":
    case "control_workflow":
    case "invite_members":
      return { adminOnly: true };
    // Only the caller's own. What else these two must keep back or say, they do themselves: `maskTimeOffResult`, `replayed`.
    case "save_time_off":
    case "update_run":
    case "save_daily_notes":
    case "create_upload":
      return {};
  }
}

export async function assertStillOpen(ctx: MutationCtx, auth: McpAuthContext, result: McpWriteResult): Promise<void> {
  const { tasks = [], docs = [], ownTasks = [], project, adminOnly } = namedBy(result);
  const idOf = async (key: string) => await resolveTaskRef(ctx, auth.orgId, key);

  const isOpen = async (): Promise<boolean> => {
    if (adminOnly && !auth.isAdmin) return false;
    if (project && !(await sitemapProject(ctx, auth, project))) return false;
    for (const key of auth.isAdmin ? [] : new Set(tasks)) {
      const id = await idOf(key);
      if (!id || !(await loadTaskForReadOrNull(ctx, id, auth))) return false;
    }
    const mayOpen = agentTaskCheck(ctx, auth);
    for (const key of auth.agent ? new Set(ownTasks) : []) {
      const id = await idOf(key);
      if (!id || !(await mayOpen(id))) return false;
    }
    const reader = docReader(ctx, auth);
    for (const id of new Set(docs)) if (!(await loadDocOrNull(ctx, auth, id, reader))) return false;
    return true;
  };
  if (!(await isOpen())) throw new ConvexError(CLOSED);
}
