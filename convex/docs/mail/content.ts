import { withLinks } from "../../../lib/docs/mail";
import { splitQuoted } from "../../../lib/docs/quoted";
import { EMPTY_DOC } from "../../../lib/docs/schema";
import { richTextOptions } from "../../lib/mcpWrites";
import { parseContent } from "../text";
import { fitsPage, markdownContent } from "../write";

type Node = { type: string; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: Node[] };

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

/** A web address as people write it, with pairs of brackets, as many of Wikipedia's have. */
const ADDRESS = /https?:\/\/(?:[^\s<>"“”()[\]]|\([^\s<>"“”()[\]]*\))+/gi;
/** What ends the sentence, not the address. */
const ENDINGS = ".,;:!?*'’…";

/** Web addresses in the words as links. */
function linked(nodes: readonly Node[]): Node[] {
  return nodes.flatMap((node): Node[] => {
    if (node.content) return [{ ...node, content: linked(node.content) }];
    const { text } = node;
    if (text === undefined || node.marks?.some(({ type }) => type === "link" || type === "code")) return [node];
    const out: Node[] = [];
    let from = 0;
    for (const { 0: found, index } of text.matchAll(ADDRESS)) {
      let end = found.length;
      while (ENDINGS.includes(found[end - 1])) end -= 1;
      const href = found.slice(0, end);
      if (/^https?:\/*$/i.test(href)) continue;
      if (index > from) out.push({ ...node, text: text.slice(from, index) });
      out.push({ ...node, text: href, marks: [...(node.marks ?? []), { type: "link", attrs: { href } }] });
      from = index + end;
    }
    if (from === 0) return [node];
    return from < text.length ? [...out, { ...node, text: text.slice(from) }] : out;
  });
}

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
  return parts.map((part) => ({ quoted: part.quoted, content: JSON.stringify({ type: "doc", content: linked(contentOf(part.text)) }) }));
}
