import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { McpAuthContext } from "./mcpAuth";
import { createRefResolver, type RefType } from "./mcpRefs";
import { runItem } from "./mcpWrites";
import type { DeleteResult } from "./mcpWriteResults";
import { removeCommentForAuth } from "../comments";
import { removeTimeEntryForAuth } from "../timeEntries";
import { formatDuration } from "../../lib/duration";
import { trashTask } from "../tasks/write";
import { removeProjectForAuth } from "../projects";
import { removeClientForAuth } from "../clients";
import { removePiece, removeTimeOff } from "./planCore";
import { planHoursAfter } from "./mcpPlanHours";
import { referenceClientPrefix } from "./helpers";
import { removeTaskAttachmentForAuth } from "../attachments";
import { removeCommentAttachmentForAuth } from "../commentAttachments";
import { agentTaskCheck, loadTaskForReadOrNull, loadTaskForWrite, taskIn } from "../tasks/access";
import { parseRef } from "../../lib/mcp/refs";
import { removeOwnComment } from "../docs/comments";
import { trashDoc } from "../docs/write";

/**
 * MCP `delete` (docs/prd-mcp.md §6, D6): exactly the app's delete paths and
 * rules, all refs in ONE mutation, all-or-nothing (I5).
 *
 * - Task → `trashTask`, the drawer's "Delete": admins only, the task goes
 *   into Trash with its sub-tasks and logged time, where an admin can restore
 *   it for 30 days. Invoiced or settled time blocks it (archive it instead).
 * - Comment → `removeCommentForAuth`: your own, or any as an admin. On a page
 *   → `removeOwnComment`: your own; the first one takes its thread along.
 * - Time entry → `removeTimeEntryForAuth`: your own, or any as an admin
 *   (members cannot even resolve others' entries); an entry settled by a
 *   close (closed period, draft or final invoice) is refused with the
 *   app's unblock message.
 * - Project → `removeProjectForAuth`, the project page's "Delete": admins
 *   only; refused while the project has time entries, a running timer,
 *   tasks, invoices or billing closes ("archive it instead",
 *   D-DELETEGUARD); its estimates and rate overrides go with it.
 * - Client → `removeClientForAuth`, the client page's "Delete": admins only;
 *   refused while any of its projects would be (the same guard, naming the
 *   project); its contacts, projects, estimates and overrides go with it.
 * - Planner bar → `removePiece`, the Planner's unschedule: admins
 *   any bar, members only their own (the task is untouched).
 * - Time off → `removeTimeOff`: admins any and the public holidays, members
 *   their own. Its label never says the kind.
 * - File (a task or comment attachment, by the file id `fetch` lists with
 *   include ["files"]) → `removeTaskAttachmentForAuth` /
 *   `removeCommentAttachmentForAuth`, the drawer's file "Delete": your own,
 *   or any as an admin; the blob and its extracted text go with it. A file
 *   on a task the caller cannot read is "not found" (I3).
 * - Page → `trashDoc`, the app's own "Delete": the page and the pages
 *   inside it go into Trash, where a person can restore them for 30 days.
 *   Whoever may read a page may do it; not a brief, and not what is under "For agents".
 * - Members and daily notes have no delete in the app; invoices are deleted
 *   through billing_preview / billing_commit.
 *
 * Every ref is resolved (and access-checked) before anything is deleted. A
 * comment or sub-task already removed with an earlier ref in the same call
 * reports "already deleted".
 *
 * Bars, time off and tasks with bars change people's days: the result carries
 * those hours (mcpPlanHours.ts).
 *
 * Read budget: ~5 ranges per ref, then the delete cascade (trashTask reads
 * the tree's time entries and org members; each task's comments, activity,
 * attachments and edges; a time entry ~6: its close, task and the activity
 * fan-out; a project its first time entry, its tasks, the org members and
 * their users, estimates and overrides; a client the same per project plus
 * one invoice probe each and its contacts — the app's own reads).
 */

const UNSUPPORTED: Partial<Record<RefType, string>> = {
  member: "a member: members are removed in the organization settings, not deleted here",
  daily_note: "a daily note: the app has no delete for notes; clear it with save_daily_notes (blank content)",
};

/** A resolved ref; `index` is its position in the call's refs (error messages name it). */
type Target =
  | { index: number; input: string; type: "task"; id: Id<"tasks">; label: string }
  | { index: number; input: string; type: "comment"; id: Id<"comments">; label: string; taskId: Id<"tasks"> }
  | { index: number; input: string; type: "doc_comment"; id: Id<"docComments">; label: string; docId: Id<"docs"> }
  | { index: number; input: string; type: "time_entry"; id: Id<"timeEntries">; label: string; taskId?: Id<"tasks"> }
  | { index: number; input: string; type: "project"; id: Id<"projects">; label: string }
  | { index: number; input: string; type: "client"; id: Id<"clients">; label: string }
  | { index: number; input: string; type: "plan_segment"; id: Id<"planSegments">; label: string; taskId?: Id<"tasks"> }
  | { index: number; input: string; type: "time_off"; id: Id<"timeOff">; label: string }
  | { index: number; input: string; type: "doc"; id: Id<"docs">; label: string; docId: Id<"docs"> }
  | { index: number; input: string; type: "file"; id: Id<"attachments">; label: string; taskId: Id<"tasks"> }
  | { index: number; input: string; type: "comment_file"; id: Id<"commentAttachments">; label: string; taskId: Id<"tasks"> };

/** What delete removes, for model-facing errors. */
const DELETABLE = "comments, time entries, projects, clients, planner bars, time off, files, and tasks and pages (into Trash)";

const UNOPENED = "a task you cannot open";

const FILE_NOT_FOUND = 'File ids are listed by fetch with include ["files"].';

/**
 * A file id (task or comment attachment), or null when `input` is no
 * attachment ID at all (then the ref resolver takes it). The file must be in
 * the caller's org on a task they can read; anything else is "not found".
 */
async function fileTarget(
  ctx: MutationCtx,
  auth: McpAuthContext,
  index: number,
  input: string,
): Promise<Target | null> {
  const parsed = parseRef(input);
  if (!parsed.ok || parsed.ref.kind !== "id" || parsed.ref.table) return null;
  const raw = parsed.ref.id;
  const notFound = () => new ConvexError(`${parsed.input} not found. ${FILE_NOT_FOUND}`);
  const taskFileId = ctx.db.normalizeId("attachments", raw);
  const commentFileId = taskFileId ? null : ctx.db.normalizeId("commentAttachments", raw);
  if (!taskFileId && !commentFileId) return null;
  const file = taskFileId ? await ctx.db.get(taskFileId) : await ctx.db.get(commentFileId!);
  if (!file || file.orgId !== auth.orgId) throw notFound();
  const access = await loadTaskForReadOrNull(ctx, file.taskId, auth);
  if (!access) throw notFound();
  const taskKey = access.task.identifier ?? access.task._id;
  if (taskFileId) {
    return { index, input, type: "file", id: taskFileId, label: `file "${file.fileName}" on ${taskKey}`, taskId: file.taskId };
  }
  return { index, input, type: "comment_file", id: commentFileId!, label: `file "${file.fileName}" on a comment on ${taskKey}`, taskId: file.taskId };
}

export async function deleteRecords(
  ctx: MutationCtx,
  auth: McpAuthContext,
  refs: readonly string[],
): Promise<DeleteResult> {
  const resolver = createRefResolver(ctx, auth);
  const mayOpen = agentTaskCheck(ctx, auth);
  const targets: Target[] = [];
  const seen = new Set<string>();
  for (const [index, input] of refs.entries()) {
    const target = await runItem(index, input, async (): Promise<Target> => {
      const file = await fileTarget(ctx, auth, index, input);
      if (file) return file;
      const resolution = await resolver.resolve(input);
      if (!resolution.ok) throw new ConvexError(resolution.message);
      const resolved = resolution.resolved;
      switch (resolved.type) {
        case "task": {
          const { task } = resolved.access;
          return { index, input, type: "task", id: task._id, label: `${task.identifier ?? task._id} · ${task.title}` };
        }
        case "comment":
          return {
            index,
            input,
            type: "comment",
            id: resolved.comment._id,
            label: `comment on ${resolved.access.task.identifier ?? resolved.access.task._id}`,
            taskId: resolved.access.task._id,
          };
        case "doc_comment":
          return { index, input, type: "doc_comment", id: resolved.comment._id, label: `comment on ${resolved.doc.title || "Untitled"}`, docId: resolved.doc._id };
        case "time_entry": {
          const { entry } = resolved;
          const task = await ctx.db.get(entry.taskId);
          const member = await ctx.db.get(entry.userId);
          const isNamed = await mayOpen(entry.taskId);
          return {
            index,
            input,
            type: "time_entry",
            id: entry._id,
            label: `time entry ${entry.date} · ${formatDuration(entry.durationMinutes)} · ${member?.name ?? "Former member"} on ${isNamed ? (task?.identifier ?? entry.taskId) : UNOPENED}`,
            taskId: isNamed ? entry.taskId : undefined,
          };
        }
        case "project": {
          const { project } = resolved;
          return { index, input, type: "project", id: project._id, label: `project ${project.code} · ${project.name}` };
        }
        case "client": {
          const { client } = resolved;
          const prefix = referenceClientPrefix(client);
          return { index, input, type: "client", id: client._id, label: `client ${prefix ? `client:${prefix} · ` : ""}${client.name}` };
        }
        case "plan_segment": {
          const { segment } = resolved;
          const task = await ctx.db.get(segment.taskId);
          const member = await ctx.db.get(segment.userId);
          const isNamed = await mayOpen(segment.taskId);
          const dates = segment.startDate === segment.endDate ? segment.startDate : `${segment.startDate} – ${segment.endDate}`;
          return {
            index,
            input,
            type: "plan_segment",
            id: segment._id,
            label: `planner bar ${dates} · ${member?.name ?? "Former member"} on ${isNamed ? (task?.identifier ?? segment.taskId) : UNOPENED}`,
            taskId: isNamed ? segment.taskId : undefined,
          };
        }
        case "time_off": {
          const { entry } = resolved;
          const dates = entry.startDate === entry.endDate ? entry.startDate : `${entry.startDate} – ${entry.endDate}`;
          const what = entry.userId
            ? `time off ${dates} · ${(await ctx.db.get(entry.userId))?.name ?? "Former member"}`
            : `public holiday ${entry.name ? `${entry.name} · ` : ""}${dates}`;
          return { index, input, type: "time_off", id: entry._id, label: what };
        }
        case "doc":
          return { index, input, type: "doc", id: resolved.doc._id, label: `page ${resolved.doc.title || "Untitled"}`, docId: resolved.doc._id };
        case "invoice":
          throw new ConvexError(
            `delete removes ${DELETABLE}. "${input}" is an invoice: a never-numbered draft is deleted with billing_preview (action delete_draft) and billing_commit.`,
          );
        default:
          throw new ConvexError(
            `delete removes ${DELETABLE}. "${input}" is ${UNSUPPORTED[resolved.type]}.`,
          );
      }
    });
    if (seen.has(target.id)) continue;
    seen.add(target.id);
    targets.push(target);
  }

  const items: DeleteResult["items"] = [];
  const hours = planHoursAfter(ctx, auth.orgId);
  for (const target of targets) {
    const action = await runItem(target.index, target.input, async () => {
      if (target.type === "doc") {
        // In Trash before, or along with a page above it in this call.
        if ((await ctx.db.get(target.id))?.archivedAt !== undefined) return "already_archived" as const;
        await trashDoc(ctx, auth, target.id);
        return "archived" as const;
      }
      if (target.type === "doc_comment") {
        const comment = await ctx.db.get(target.id);
        // Gone with the first comment of its thread, in this same call.
        if (!comment || comment.deletedAt !== undefined || (await ctx.db.get(comment.threadId))?.state === "deleted") return "already_deleted" as const;
        await removeOwnComment(ctx, auth, target.id);
        return "deleted" as const;
      }
      if (target.type === "task") {
        // Along with its parent in this call.
        if (!(await taskIn(ctx, auth.orgId, target.id))) return "already_archived" as const;
        const access = await loadTaskForWrite(ctx, target.id, auth);
        await hours.task(access.task);
        await trashTask(ctx, access);
        return "archived" as const;
      }
      if ((await ctx.db.get(target.id)) === null) return "already_deleted" as const;
      // Into Trash with its task, in this same call.
      if ("taskId" in target && target.taskId && !(await taskIn(ctx, auth.orgId, target.taskId))) return "already_archived" as const;
      if (target.type === "comment") {
        await removeCommentForAuth(ctx, auth, target.id);
      } else if (target.type === "time_entry") {
        await removeTimeEntryForAuth(ctx, auth, target.id);
      } else if (target.type === "project") {
        await removeProjectForAuth(ctx, auth, { id: target.id });
      } else if (target.type === "client") {
        await removeClientForAuth(ctx, auth, { id: target.id });
      } else if (target.type === "file") {
        await removeTaskAttachmentForAuth(ctx, auth, target.id);
      } else if (target.type === "comment_file") {
        await removeCommentAttachmentForAuth(ctx, auth, target.id);
      } else if (target.type === "time_off") {
        hours.timeOff(await removeTimeOff(ctx, auth, target.id));
      } else {
        hours.piece(await removePiece(ctx, auth, target.id));
      }
      return "deleted" as const;
    });
    const type = target.type === "comment_file" ? "file" : target.type === "doc_comment" ? "comment" : target.type;
    items.push({ input: target.input, type, label: target.label, ...("taskId" in target ? { taskId: target.taskId } : "docId" in target ? { docId: target.docId } : {}), action });
  }
  return { tool: "delete", items, ...(await hours.result()) };
}
