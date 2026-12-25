import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { AuthContext } from "../lib/auth";
import { parseContent } from "./text";
import { ancestorsOf, bodyOf, saveSteps } from "./write";

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * An agent made a task from a checkbox of a page: that line becomes the task
 * (docs/prd-docs.md §4), or "Create task" would offer it again. Only an open
 * checkbox that says exactly the words, and is the only one that does; a brief
 * changes by a decision only, and the agents' instructions by people only.
 */
export async function lineBecomesTask(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, taskId: Id<"tasks">, words: string): Promise<boolean> {
  const doc = (await ctx.db.get(docId))!;
  if (doc.kind === "brief" || !plain(words)) return false;
  if ([doc, ...(await ancestorsOf(ctx, doc))].some((d) => d.systemKey === "for_agents")) return false;
  const body = (await bodyOf(ctx, docId))!;
  const content = parseContent(body.content);
  const lines: { pos: number; text: PMNode }[] = [];
  let isThere = false;
  content.descendants((node, pos) => {
    if (node.attrs.taskId === taskId) isThere = true;
    const text = node.type.name === "taskItem" && !node.attrs.checked && !node.attrs.taskId ? node.firstChild : null;
    if (text && plain(text.textContent) === plain(words)) lines.push({ pos, text });
  });
  if (isThere || lines.length !== 1) return false;
  const [{ pos, text }] = lines;
  const tr = new Transform(content);
  tr.delete(pos + 2, pos + 2 + text.content.size).setNodeAttribute(pos, "taskId", taskId);
  await saveSteps(ctx, auth, doc, body, tr, `agent:${auth.userId}`, "agent");
  return true;
}
