import { withLinks } from "../../../lib/docs/mail";
import { splitQuoted } from "../../../lib/docs/quoted";
import { EMPTY_DOC } from "../../../lib/docs/schema";
import { richTextOptions } from "../../lib/mcpWrites";
import { parseContent } from "../text";
import { fitsPage, markdownContent } from "../write";

type Node = { type: string; text?: string; content?: Node[] };

/** Part of an email as the app shows it: Tiptap JSON, and whether it is the history below it. */
export type MailPartContent = { quoted: boolean; content: string };

/** More changes between own and quoted lines than this are no conversation, so nothing is folded. */
const PARTS_MAX = 60;

/** The words with no markdown read into them. */
const plainContent = (text: string): Node[] =>
  text.split(/\n{2,}/).filter((part) => part.trim()).map((part) => ({
    type: "paragraph",
    content: part.split("\n").flatMap((line, i): Node[] => [...(i > 0 ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
  }));

/** The words as page content. They are not written for the app: "@name" calls nobody, and what makes no page stays plain. */
function contentOf(text: string): Node[] {
  try {
    const doc = markdownContent(withLinks(text), { read: richTextOptions(), write: {} }, parseContent(JSON.stringify(EMPTY_DOC)));
    if (fitsPage(doc)) return (doc.toJSON() as Node).content ?? [];
  } catch {
    // Read as plain words below.
  }
  return plainContent(text);
}

/** An email in parts, own words and quoted history, in the order they stand in. */
export function mailParts(text: string): MailPartContent[] {
  const split = splitQuoted(text);
  const parts = split.length > PARTS_MAX ? [{ quoted: false, text }] : split;
  return parts.map((part) => ({ quoted: part.quoted, content: JSON.stringify({ type: "doc", content: contentOf(part.text) }) }));
}
