import type { Node as PMNode } from "@tiptap/pm/model";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { docSchema } from "../../lib/docs/schema";
import { cutText } from "../../lib/plain-line";

/** What is derived from a page's text: search text and the pages it mentions. */

/** All of the longest transcript (400,000 characters), in most alphabets, and below Convex's 1 MiB for a document. */
const SEARCH_TEXT_MAX = 401_000;
const SEARCH_BYTES_MAX = 950_000;
const LINKS_MAX = 200;

export function parseContent(content: string): PMNode {
  return docSchema().nodeFromJSON(JSON.parse(content));
}

/** As a page starts: one line with nothing on it. */
export function isBlank(body: Doc<"docBodies"> | null): boolean {
  if (!body) return true;
  const { childCount, firstChild } = parseContent(body.content);
  return childCount === 0 || (childCount === 1 && firstChild!.isTextblock && firstChild!.content.size === 0);
}

/**
 * Plain text, one line per block. Task lines are empty: the task has its own search row. Mentioned
 * pages too: their titles are not for everyone who reads this one.
 */
export function plainText(doc: PMNode): string {
  const lines: string[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock) return true;
    let line = "";
    node.forEach((child) => {
      if (child.isText) line += child.text;
      else if (child.type.name === "hardBreak") line += " ";
      else if (child.type.name === "mention") line += String(child.attrs.label ?? "");
      else if (child.type.name === "dateMention") line += String(child.attrs.date ?? "");
    });
    if (line.trim()) lines.push(line.trim());
    return false;
  });
  return lines.join("\n");
}

export function searchBody(title: string, text: string): string {
  const whole = cutText(`${title}\n${text}`.normalize("NFC"), SEARCH_TEXT_MAX);
  const bytes = new TextEncoder().encode(whole).length;
  return bytes <= SEARCH_BYTES_MAX ? whole : cutText(whole, Math.floor(SEARCH_BYTES_MAX / 4));
}

export function mentionedDocs(ctx: MutationCtx, doc: PMNode): Id<"docs">[] {
  const ids = new Set<Id<"docs">>();
  doc.descendants((node) => {
    if (node.type.name === "pageMention" && typeof node.attrs.docId === "string" && ids.size < LINKS_MAX) {
      const id = ctx.db.normalizeId("docs", node.attrs.docId);
      if (id) ids.add(id);
    }
  });
  return [...ids];
}
