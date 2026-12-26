/**
 * Where the threads of a page are in its text, and how they stay there when the
 * text is replaced as a whole (docs/prd-docs.md §5 "Comments", §10).
 *
 * A thread's words carry its id as a `comment` mark on every piece; an image
 * carries it itself. Typing and small edits keep them by themselves. A rewritten
 * or restored text arrives without them, so they are looked up again by the words.
 */
import type { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";

export type Range = { from: number; to: number };
export type Anchor = {
  /** The pieces in the order of the text, touching ones joined. */
  ranges: Range[];
  words: string;
  onImage: boolean;
};

const threadIdOf = (attrs: Record<string, unknown>): string | null => (typeof attrs.threadId === "string" && attrs.threadId ? attrs.threadId : null);

/** Every thread id in the text, with its place. */
export function anchorsOf(doc: PMNode): Map<string, Anchor> {
  const found = new Map<string, Anchor>();
  const add = (id: string, from: number, to: number, words: string, onImage: boolean) => {
    const anchor = found.get(id);
    if (!anchor) return void found.set(id, { ranges: [{ from, to }], words, onImage });
    const last = anchor.ranges[anchor.ranges.length - 1];
    if (last.to === from) last.to = to;
    else anchor.ranges.push({ from, to });
    anchor.words += last.to === to ? words : ` ${words}`;
  };
  doc.descendants((node, pos) => {
    if (node.type.name === "image") {
      const id = threadIdOf(node.attrs);
      if (id) add(id, pos, pos + node.nodeSize, "", true);
    }
    if (!node.isInline) return;
    for (const mark of node.marks) {
      const id = mark.type.name === "comment" ? threadIdOf(mark.attrs) : null;
      if (id) add(id, pos, pos + node.nodeSize, node.text ?? "", false);
    }
  });
  return found;
}

type Block = { pos: number; text: string };

/** The text of every textblock, one character per position. */
function blocksOf(doc: PMNode): Block[] {
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.forEach((child) => (text += child.isText ? child.text! : "\ufffc".repeat(child.nodeSize)));
    blocks.push({ pos: pos + 1, text });
    return false;
  });
  return blocks;
}

function common(a: string, b: string, fromEnd: boolean): number {
  const max = Math.min(a.length, b.length);
  let n = 0;
  while (n < max && (fromEnd ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n += 1;
  return n;
}

/** Words too short to be sure of without the text around them. */
const SURE_LENGTH = 12;

/** Where `old`'s characters `[start, end)` are now; null when the words are gone or could be several places. */
function findWords(oldBlocks: readonly Block[], old: Block, start: number, end: number, next: readonly Block[]): Range | null {
  const same = next.filter((b) => b.text === old.text);
  if (same.length > 0) {
    const nth = oldBlocks.filter((b) => b.text === old.text).indexOf(old);
    const block = same[Math.min(nth, same.length - 1)];
    return { from: block.pos + start, to: block.pos + end };
  }
  const words = old.text.slice(start, end);
  if (!words.trim()) return null;
  const before = old.text.slice(0, start);
  const after = old.text.slice(end);
  let best: { at: number; score: number } | null = null;
  let places = 0;
  let tie = false;
  for (const block of next) {
    for (let i = block.text.indexOf(words); i !== -1; i = block.text.indexOf(words, i + 1)) {
      places += 1;
      const score = common(before, block.text.slice(0, i), true) + common(after, block.text.slice(i + words.length), false);
      if (!best || score > best.score) {
        best = { at: block.pos + i, score };
        tie = false;
      } else if (score === best.score) tie = true;
    }
  }
  if (!best || tie || (best.score === 0 && !(places === 1 && words.length >= SURE_LENGTH))) return null;
  return { from: best.at, to: best.at + words.length };
}

/** The text around a quote, to tell it from the same words elsewhere. */
export type Near = { before: string; after: string };
/** Letters on each side: enough to be this place and no other. */
export const NEAR_LENGTH = 24;

/**
 * The text as a quote says it, one line: blocks and runs of spaces count as one
 * space, and people and dates as what they show. `places` has each letter's place.
 */
function quoteLine(doc: PMNode): { line: string; places: Range[] } {
  let line = "";
  const places: Range[] = [];
  const add = (text: string, from: number, to: number) => {
    for (const char of text) {
      const isSpace = /\s/.test(char);
      if (isSpace && (line === "" || line.endsWith(" "))) continue;
      const letter = isSpace ? " " : char;
      line += letter;
      for (let i = 0; i < letter.length; i += 1) places.push({ from, to });
    }
  };
  doc.descendants((node, pos) => {
    if (node.isTextblock) add(" ", pos, pos + 1);
    if (node.isText) for (let i = 0; i < node.text!.length; i += 1) add(node.text![i], pos + i, pos + i + 1);
    else if (node.isInline && node.isLeaf) add(node.type.name === "mention" ? `@${node.attrs.label ?? ""}` : String(node.attrs.date ?? ""), pos, pos + node.nodeSize);
  });
  return { line, places };
}

// Half an emoji is no valid text, and the server refuses it.
const cutStart = (text: string) => (/^[\udc00-\udfff]/.test(text) ? text.slice(1) : text);
export const cutEnd = (text: string) => (/[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text);

const QUOTE_MAX = 300;
/** The words of a selection as a thread keeps them. */
export const quoteOf = (words: string): string => cutEnd(words.replace(/\s+/g, " ").trim().slice(0, QUOTE_MAX));

const around = (line: string, start: number, end: number): Near => ({
  before: cutStart(line.slice(Math.max(0, start - NEAR_LENGTH), start)),
  after: cutEnd(line.slice(end, end + NEAR_LENGTH)),
});
/** Cut for its length, not because the text begins or ends there; one less when an emoji stood at the cut. */
const isFull = (side: string) => side.length >= NEAR_LENGTH - 1;

/** What stands around the quote of the words in `range`. */
export function nearOf(doc: PMNode, { from, to }: Range): Near {
  const { line, places } = quoteLine(doc);
  let start = places.findIndex((place) => place.from >= from);
  if (start === -1) start = line.length;
  let end = places.findIndex((place) => place.from >= to);
  if (end === -1) end = line.length;
  while (start < end && line[start] === " ") start += 1;
  while (end > start && line[end - 1] === " ") end -= 1;
  return around(line, start, start + quoteOf(line.slice(start, end)).length);
}

/**
 * Where a thread's quote is in the text. Both sides have to be as they were, or
 * one of them for its full length; null when no place is, or more than one.
 */
export function findQuote(doc: PMNode, quote: string, near: Near): Range | null {
  if (!quote) return null;
  const { line, places } = quoteLine(doc);
  let best: { range: Range; sides: number } | null = null;
  let tie = false;
  for (let i = line.indexOf(quote); i !== -1; i = line.indexOf(quote, i + 1)) {
    const { before, after } = around(line, i, i + quote.length);
    const sameBefore = before === near.before;
    const sameAfter = after === near.after;
    const sides = sameBefore && sameAfter ? 2 : (sameBefore && isFull(before)) || (sameAfter && isFull(after)) ? 1 : 0;
    if (sides === 0) continue;
    if (!best || sides > best.sides) {
      best = { range: { from: places[i].from, to: places[i + quote.length - 1].to }, sides };
      tie = false;
    } else if (sides === best.sides) tie = true;
  }
  return best && !tie ? best.range : null;
}

/** The one image of the text with this address and no thread; null when there are more, or none. */
export function findImage(doc: PMNode, src: string): number | null {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "image" && node.attrs.src === src) found.push(threadIdOf(node.attrs) ? -1 : pos);
  });
  return found.length === 1 && found[0] >= 0 ? found[0] : null;
}

/** `next` with the threads of `doc` put back on their words, unless it has them already. */
export function keepAnchors(doc: PMNode, next: Fragment): Fragment {
  const marked = anchorsOf(doc);
  if (marked.size === 0 || next.size === 0) return next;
  const mark = doc.type.schema.marks.comment;
  const tr = new Transform(doc.type.create(null, next));
  const present = anchorsOf(tr.doc);
  const oldBlocks = blocksOf(doc);
  const nextBlocks = blocksOf(tr.doc);

  const images = (node: PMNode) => {
    const list: { pos: number; node: PMNode }[] = [];
    node.descendants((child, pos) => {
      if (child.type.name === "image") list.push({ pos, node: child });
    });
    return list;
  };
  const oldImages = images(doc);
  for (const [i, image] of oldImages.entries()) {
    const id = threadIdOf(image.node.attrs);
    if (!id || present.has(id)) continue;
    const src = image.node.attrs.src;
    const nth = oldImages.slice(0, i).filter((o) => o.node.attrs.src === src).length;
    const same = images(tr.doc).filter((n) => n.node.attrs.src === src && !threadIdOf(n.node.attrs));
    const target = same[Math.min(nth, same.length - 1)];
    if (target) tr.setNodeAttribute(target.pos, "threadId", id);
  }

  for (const [id, anchor] of marked) {
    if (anchor.onImage || present.has(id)) continue;
    for (const { from, to } of anchor.ranges) {
      for (const block of oldBlocks) {
        const start = Math.max(from - block.pos, 0);
        const end = Math.min(to - block.pos, block.text.length);
        if (start >= end) continue;
        const place = findWords(oldBlocks, block, start, end, nextBlocks);
        if (place) tr.addMark(place.from, place.to, mark.create({ threadId: id }));
      }
    }
  }
  return tr.doc.content;
}
