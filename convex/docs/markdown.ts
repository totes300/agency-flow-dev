import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { richTextOptions } from "../lib/mcpWrites";
import { loadTaskForReadOrNull } from "../tasks/access";
import { resolveTaskRef } from "../tasks/lookup";
import type { MarkdownSyntax } from "../../lib/docs/edit";
import { runInto } from "../../lib/mcp/mention-handle";
import { docReader, loadDocOrNull } from "./access";

/**
 * How a page reads as markdown for one person: the tasks, people and pages in it
 * are looked up beforehand with that person's access, because converting text
 * cannot wait for the database. A task they may not see shows its key only (§4).
 */
export async function markdownSyntax(
  ctx: QueryCtx | MutationCtx,
  auth: AuthContext,
  /** Stored texts to render. */
  contents: readonly string[],
  /** Markdown to parse. */
  markdowns: readonly string[] = [],
  /** Off for text that was on the page before: it is put back as it was. */
  refuseLostMentions = true,
): Promise<MarkdownSyntax> {
  const stored = contents.join("\n");
  const written = markdowns.join("\n");
  const reader = docReader(ctx, auth);

  const lines = new Map<string, { key: string; title: string; done: boolean }>();
  const taskIds = new Map<string, string>();
  const addTask = async (raw: string) => {
    const id = ctx.db.normalizeId("tasks", raw);
    const task = id ? await ctx.db.get(id) : null;
    if (!task || task.orgId !== auth.orgId || !task.identifier) return;
    const readable = (await loadTaskForReadOrNull(ctx, task._id, auth)) !== null;
    lines.set(raw, { key: task.identifier, title: readable ? task.title : "", done: readable && task.statusCategory === "completed" });
    // Its line stays its line when the text comes back, also for someone who sees only the key.
    taskIds.set(task.identifier, raw);
  };
  for (const raw of unique(stored.matchAll(/"taskId":"([^"]+)"/g))) await addTask(raw);
  for (const key of unique(written.matchAll(/\b([A-Z][A-Z0-9]{0,15}-\d{1,9})\b/g))) {
    if (taskIds.has(key)) continue;
    const taskId = await resolveTaskRef(ctx, auth.orgId, key);
    if (taskId && (await loadTaskForReadOrNull(ctx, taskId, auth))) await addTask(taskId);
  }

  const titles = new Map<string, string>();
  const pages = new Set<string>();
  const kept = new Set([...stored.matchAll(/"docId":"([^"]+)"/g)].map((m) => m[1]));
  for (const raw of unique([...stored.matchAll(/"docId":"([^"]+)"/g), ...written.matchAll(/\(doc:([^)\s]+)\)/g)])) {
    const id = ctx.db.normalizeId("docs", raw);
    const doc = id ? await loadDocOrNull(ctx, auth, id, reader) : null;
    if (doc) titles.set(raw, doc.title || "Untitled");
    // A mention already on the page stays one, also for someone who may not open that page.
    if (doc || kept.has(raw)) pages.add(raw);
  }

  const handles = new Map<string, string>();
  const people = new Map<string, { id: string; label: string }>();
  if (/"type":"mention"/.test(stored) || written.includes("@")) {
    const members = await ctx.db.query("orgMembers").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(1000);
    for (const member of members) {
      const user = member.userId ? await ctx.db.get(member.userId as Id<"users">) : null;
      // As mcpRecords.ts richTextMarkdown: an agent has no email and is written by its id.
      const handle = user?.isAgent ? `agent:${user._id}` : user?.email;
      if (!user || !handle || user.deletedAt) continue;
      handles.set(user._id, handle);
      people.set(user.isAgent ? handle : handle.toLowerCase(), { id: user._id, label: user.name });
    }
  }

  return {
    read: {
      ...richTextOptions(),
      mention: (handle) => {
        const person = people.get(handle);
        const meant = person || !refuseLostMentions ? null : runInto(handle, people.keys());
        if (meant) throw new ConvexError(`@${handle} is not in this workspace, @${meant} is. For an ending right after it write @<${meant}>${handle.slice(meant.length)}, or \\@ to keep the text as written.`);
        return person ?? null;
      },
      page: { task: (key) => taskIds.get(key) ?? null, doc: (id) => pages.has(id) },
    },
    write: { mentionHandle: (id) => handles.get(id), taskLine: (id) => lines.get(id), pageTitle: (id) => titles.get(id) },
  };
}

function unique(matches: Iterable<RegExpMatchArray>): string[] {
  return [...new Set([...matches].map((m) => m[1]))].slice(0, 500);
}
