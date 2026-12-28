import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { loadTaskForReadOrNull } from "../tasks/access";
import { loadDocOrNull } from "./access";
import { parseContent } from "./text";
import { bodyOf, findPlaybooks, withoutLinks } from "./write";

/** Playbooks (docs/prd-project-start.md): pages right inside "Playbooks" under Company, copied into tasks. */

/** The text is copied into every task made from it. */
const PLAYBOOK_CHARS_MAX = 100_000;

/**
 * A playbook whose text may go into a task: on its shelf, and open to the whole
 * workspace, because everybody on the task will read it. Null otherwise.
 */
export async function usablePlaybook(ctx: QueryCtx | MutationCtx, auth: AuthContext, docId: Id<"docs">): Promise<Doc<"docs"> | null> {
  const doc = await loadDocOrNull(ctx, auth, docId);
  if (!doc || doc.archivedAt !== undefined || doc.scope !== "company" || !doc.parentDocId) return null;
  return (await findPlaybooks(ctx, auth.orgId))?._id === doc.parentDocId ? doc : null;
}

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: unknown[]; text?: string };

/**
 * What a playbook puts in a task's description: its text with every box open.
 * Only words are taken over from what lives on pages alone, and nobody is
 * mentioned: a copy must not notify people or wake agents.
 */
export async function playbookBlocks(ctx: QueryCtx | MutationCtx, auth: AuthContext, playbook: Doc<"docs">): Promise<Json[]> {
  const body = await bodyOf(ctx, playbook._id);
  if (!body) return [];
  if (body.content.length > PLAYBOOK_CHARS_MAX) throw new ConvexError(`The playbook “${playbook.title}” is too long to copy into a task.`);

  const titles = new Map<string, string>();
  for (const [, raw] of body.content.matchAll(/"taskId":"([^"]+)"/g)) {
    const taskId = ctx.db.normalizeId("tasks", raw);
    const access = taskId && !titles.has(raw) ? await loadTaskForReadOrNull(ctx, taskId, auth) : null;
    if (access) titles.set(raw, access.task.title);
  }
  const pages = new Map<string, string>();
  for (const [, raw] of body.content.matchAll(/"docId":"([^"]+)"/g)) {
    const id = ctx.db.normalizeId("docs", raw);
    const page = id && !pages.has(raw) ? await loadDocOrNull(ctx, auth, id) : null;
    // A title only some may read stays out of a text everyone on the task reads.
    if (page?.scope === "company") pages.set(raw, page.title);
  }

  const text = (words: unknown, marks?: unknown[]): Json[] => (typeof words === "string" && words ? [{ type: "text", text: words, ...(marks ? { marks } : {}) }] : []);
  const convert = (node: Json): Json[] => {
    switch (node.type) {
      case "mention":
        return text(node.attrs?.label, node.marks);
      case "dateMention":
        return text(node.attrs?.date, node.marks);
      case "pageMention":
        return text(pages.get(String(node.attrs?.docId)), node.marks);
      case "citation":
      case "taskTag":
        return [];
    }
    const next: Json = { ...node };
    if (node.content) next.content = node.content.flatMap(convert);
    if (node.type === "callout") next.type = "blockquote";
    if (node.type === "taskItem") next.attrs = { checked: false };
    if (node.type === "image" && node.attrs) {
      next.attrs = { ...node.attrs };
      delete next.attrs.threadId;
    }
    return [next];
  };
  const blocks = (withoutLinks(parseContent(body.content), titles).toJSON() as Json).content ?? [];
  const copied = blocks.flatMap(convert);
  return copied.length === 1 && copied[0].type === "paragraph" && !copied[0].content?.length ? [] : copied;
}

/** A task description from blocks; undefined when there are none. */
export function descriptionOf(blocks: readonly Json[]): string | undefined {
  return blocks.length > 0 ? JSON.stringify({ type: "doc", content: blocks }) : undefined;
}

/** "Sections of this page:" and the list; nothing for a page without sections. */
export function sectionBlocks(sections: readonly string[]): Json[] {
  if (sections.length === 0) return [];
  const paragraph = (words: string): Json => ({ type: "paragraph", content: [{ type: "text", text: words }] });
  return [
    paragraph("Sections of this page:"),
    { type: "bulletList", content: sections.map((name) => ({ type: "listItem", content: [paragraph(name)] })) },
  ];
}
