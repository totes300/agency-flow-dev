import { withLinks } from "../../../lib/docs/mail";
import { PICTURE_MARK } from "../../../lib/docs/mail";
import { splitQuoted } from "../../../lib/docs/quoted";
import { EMPTY_DOC } from "../../../lib/docs/schema";
import { richTextOptions } from "../../lib/mcpWrites";
import { parseContent } from "../text";
import { fitsPage, markdownContent } from "../write";

type Node = { type: string; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: Node[] };

/** A picture of an email. `inText`: it stands in the place of this mark, from 1. */
export type MailPicture = { url: string; name: string; inText?: number };

/** Part of an email as the app shows it. */
export type MailPartContent =
  /** Tiptap JSON, and whether it is the history below the email. */
  | { type: "words"; quoted: boolean; content: string }
  /** `below`: it has no place in the words. */
  | { type: "picture"; url: string; name: string; below: boolean }
  /** Where a picture stood that nobody saved. */
  | { type: "missing"; name: string };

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

/** Marks of one email that are looked at; the rest stay words. */
const MARKS_MAX = 50;

const marksIn = (text: string) => [...text.matchAll(PICTURE_MARK)].map(({ 0: mark, 1: image, 2: cid, index }) => ({ name: (image ?? cid).trim(), from: index, to: index + mark.length }));

function splitMail(text: string) {
  const split = splitQuoted(text);
  return split.length > PARTS_MAX ? [{ quoted: false, text }] : split;
}

/** The names of the pictures that stood in the email's own words, in their order: what `inText` counts. */
export const pictureNames = (text: string): string[] => splitMail(text).flatMap((part) => (part.quoted ? [] : marksIn(part.text).map(({ name }) => name))).slice(0, MARKS_MAX);

const wordsPart = (text: string, quoted: boolean): MailPartContent => ({ type: "words", quoted, content: JSON.stringify({ type: "doc", content: linked(contentOf(text)) }) });

/** Whether nothing else is on the line. Marks inside a line are mostly the icons of a signature: nobody misses those. */
const isOwnLine = (text: string, from: number, to: number) => /(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, text.lastIndexOf("\n", from - 1)), from)) && /^[ \t\r]*(?:\n|$)/.test(text.slice(to, to + 200));

/**
 * An email in parts, own words, pictures and quoted history, in the order they
 * stand in, and then the pictures without a place. History keeps its marks:
 * the picture is at the email that is repeated.
 */
export function mailParts(text: string, pictures: readonly MailPicture[] = []): MailPartContent[] {
  const left = new Set(pictures);
  let mark = 0;
  const parts = splitMail(text).flatMap((part): MailPartContent[] => {
    if (part.quoted) return [wordsPart(part.text, true)];
    const out: MailPartContent[] = [];
    let from = 0;
    const wordsTo = (to: number) => {
      const words = part.text.slice(from, to);
      if (words.trim()) out.push(wordsPart(words, false));
    };
    for (const { name, ...place } of marksIn(part.text)) {
      mark += 1;
      if (mark > MARKS_MAX) break;
      const picture = pictures.find(({ inText }) => inText === mark);
      if (!picture && !isOwnLine(part.text, place.from, place.to)) continue;
      wordsTo(place.from);
      from = place.to;
      out.push(picture ? { type: "picture", url: picture.url, name: picture.name, below: false } : { type: "missing", name });
      if (picture) left.delete(picture);
    }
    wordsTo(part.text.length);
    return out;
  });
  return [...parts, ...[...left].map(({ url, name }): MailPartContent => ({ type: "picture", url, name, below: true }))];
}
