/**
 * Edits an agent sends as markdown, applied to a page as the smallest possible
 * change (docs/prd-docs.md §8). Everything outside that change keeps its exact
 * nodes, so comment anchors, underline, image sizes and what a person is typing
 * next to it all survive.
 *
 * How: the page is rendered block by block; `old_text` must occur exactly once;
 * the blocks it touches are parsed twice, before and after the replacement. Where
 * the first parse lines up with the page position by position, the difference of
 * the two parses is also the difference to make in the page. Where it does not
 * (something markdown cannot carry), the same is tried inside the touched block,
 * down to the words of one line. An edit nothing can take safely is refused.
 */
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { ReplaceStep, Transform } from "@tiptap/pm/transform";
import { markdownToTiptap, type MarkdownToTiptapOptions } from "../mcp/markdown-tiptap";
import { markMentions } from "../mention-marks";
import { tiptapToMarkdown, type TiptapMarkdownOptions } from "../mcp/tiptap-markdown";

export type MarkdownSyntax = { read: MarkdownToTiptapOptions; write: TiptapMarkdownOptions };

export class DocEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocEditError";
  }
}

const SEP = "\n\n";

export function parseMarkdown(schema: Schema, markdown: string, options: MarkdownToTiptapOptions): Fragment {
  const content = markdownToTiptap(markdown, options).content;
  return Fragment.from(content.map((n) => schema.nodeFromJSON(n)));
}

/** What markdown says, with its mentions marked as written over MCP; those `stored` has keep their mark. */
function parseWritten(schema: Schema, markdown: string, options: MarkdownToTiptapOptions, stored?: Fragment): Fragment {
  const parsed = parseMarkdown(schema, markdown, options);
  return parsed.size === 0 ? parsed : Fragment.fromJSON(schema, markMentions(parsed.toJSON(), stored?.toJSON()));
}

/** The whole page rewritten as `markdown`. */
export function parseRewrite(doc: PMNode, markdown: string, options: MarkdownToTiptapOptions): Fragment {
  return parseWritten(doc.type.schema, markdown, options, doc.content);
}

/** Replaces `[from, to)` of the page with `next`, touching only what differs. */
function replaceDiffering(tr: Transform, from: number, before: Fragment, after: Fragment, to: number): void {
  const start = before.findDiffStart(after, from);
  if (start === null) return;
  const end = before.findDiffEnd(after, to, from + after.size)!;
  let { a: endBefore, b: endAfter } = end;
  // Repeated text can make the two ends cross the start: push them back together.
  const overlap = start - Math.min(endBefore, endAfter);
  if (overlap > 0) {
    endBefore += overlap;
    endAfter += overlap;
  }
  // `after` as a document of its own, so the slice can be cut at any depth.
  const holder = tr.doc.type.create(null, after);
  const exact = new ReplaceStep(start, endBefore, holder.slice(start - from, endAfter - from));
  // Pushed together, the two ends can be at different depths: `tr.replace` would then make it fit by nesting one table in another.
  if (tr.maybeStep(exact).failed) tr.step(new ReplaceStep(from, to, new Slice(after, 0, 0)));
}

/** Pairs of blocks compared at most when looking for those that stay. */
const PAIRS_MAX = 1_000_000;

/** The blocks both have, in order, as pairs of indexes: as many as possible. Null when there are too many to compare. */
function sameBlocks(before: Fragment, after: Fragment): [number, number][] | null {
  let head = 0;
  while (head < before.childCount && head < after.childCount && before.child(head).eq(after.child(head))) head += 1;
  let tail = 0;
  const most = Math.min(before.childCount, after.childCount) - head;
  while (tail < most && before.child(before.childCount - 1 - tail).eq(after.child(after.childCount - 1 - tail))) tail += 1;
  const rows = before.childCount - head - tail;
  const columns = after.childCount - head - tail;
  if (rows * columns > PAIRS_MAX) return null;
  const a = Array.from({ length: rows }, (_, i) => before.child(head + i));
  const b = Array.from({ length: columns }, (_, j) => after.child(head + j));
  const same = a.map((x) => b.map((y) => x.nodeSize === y.nodeSize && x.eq(y)));
  const longest = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) longest[i][j] = same[i][j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  }
  const pairs = Array.from({ length: head }, (_, i): [number, number] => [i, i]);
  for (let i = 0, j = 0; i < rows && j < columns; ) {
    if (same[i][j]) pairs.push([head + i++, head + j++]);
    else if (longest[i + 1][j] >= longest[i][j + 1]) i += 1;
    else j += 1;
  }
  for (let k = tail; k > 0; k -= 1) pairs.push([before.childCount - k, after.childCount - k]);
  return pairs;
}

/** As `replaceDiffering`, but every block both have stays as it is, with what somebody is typing in it. */
function replaceBlocks(tr: Transform, from: number, before: Fragment, after: Fragment): void {
  const pairs = sameBlocks(before, after);
  if (!pairs) return replaceDiffering(tr, from, before, after, from + before.size);
  const starts = [from];
  before.forEach((node) => starts.push(starts.at(-1)! + node.nodeSize));
  const part = (fragment: Fragment, first: number, last: number) => Fragment.from(Array.from({ length: last - first }, (_, i) => fragment.child(first + i)));
  // Last first, so the places before stay what they were.
  let [endBefore, endAfter] = [before.childCount, after.childCount];
  for (const [i, j] of [...pairs, [-1, -1]].sort((x, y) => y[0] - x[0])) {
    const old = part(before, i + 1, endBefore);
    const now = part(after, j + 1, endAfter);
    const [x, y] = [old.firstChild, now.firstChild];
    if (old.childCount === 1 && now.childCount === 1 && !x!.isTextblock && !x!.isLeaf && x!.sameMarkup(y!)) replaceBlocks(tr, starts[i + 1] + 1, x!.content, y!.content);
    else if (old.size > 0 || now.size > 0) replaceDiffering(tr, starts[i + 1], old, now, starts[endBefore]);
    [endBefore, endAfter] = [i, j];
  }
}

/** Turns `doc` into `next` with small changes (a restored version, a rewritten page). */
export function replaceAll(doc: PMNode, next: Fragment): Transform {
  const tr = new Transform(doc);
  const content = next.size > 0 ? next : Fragment.from(doc.type.schema.nodes.paragraph.create());
  replaceBlocks(tr, 0, doc.content, content);
  return tr;
}

/** A table's first row reads back as headers whatever it was. */
const kindOf = (node: PMNode) => (node.type.name === "tableHeader" ? "tableCell" : node.type.name);

/** Same positions, same text, same kinds of blocks: a position in one is that position in the other. */
function linesUp(a: Fragment, b: Fragment): boolean {
  if (a.size !== b.size || a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i += 1) {
    const x = a.child(i);
    const y = b.child(i);
    if (kindOf(x) !== kindOf(y) || x.nodeSize !== y.nodeSize) return false;
    if (x.isTextblock) {
      if (flat(x) !== flat(y)) return false;
    } else if (!linesUp(x.content, y.content)) return false;
  }
  return true;
}

/** The text of a textblock with one character per position. */
function flat(node: PMNode): string {
  return node.textBetween(0, node.content.size, "", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "\ufffc"));
}

/** Can turn into the other by changing its attributes and what is inside. */
function alike(a: PMNode, b: PMNode): boolean {
  return kindOf(a) === kindOf(b) || (a.isTextblock && b.isTextblock && !a.type.spec.code && !b.type.spec.code);
}

/**
 * Makes in the page the difference between two parses that line up with it.
 * Goes node by node, last first: a ticked box or a new heading level changes
 * only that attribute, and the words inside keep their marks.
 */
function applyDifference(tr: Transform, from: number, before: Fragment, after: Fragment, to: number): void {
  let head = 0;
  while (head < before.childCount && head < after.childCount && before.child(head).eq(after.child(head))) head += 1;
  let tail = 0;
  while (
    tail < before.childCount - head &&
    tail < after.childCount - head &&
    before.child(before.childCount - 1 - tail).eq(after.child(after.childCount - 1 - tail))
  ) {
    tail += 1;
  }
  const count = before.childCount - head - tail;
  const pairs = Array.from({ length: Math.max(count, 0) }, (_, i) => head + i);
  if (count !== after.childCount - head - tail || !pairs.every((i) => alike(before.child(i), after.child(i)))) {
    replaceDiffering(tr, from, before, after, to);
    return;
  }
  const starts: number[] = [];
  before.forEach((_, offset) => starts.push(from + offset));
  for (const i of pairs.reverse()) {
    const x = before.child(i);
    const y = after.child(i);
    const pos = starts[i];
    if (x.isTextblock) replaceDiffering(tr, pos + 1, x.content, y.content, pos + 1 + x.content.size);
    else if (!x.isLeaf) applyDifference(tr, pos + 1, x.content, y.content, pos + 1 + x.content.size);
    const changed = Object.fromEntries(Object.entries(y.attrs).filter(([name, value]) => value !== x.attrs[name]));
    if (kindOf(x) !== kindOf(y)) tr.setNodeMarkup(pos, y.type, y.attrs);
    else if (Object.keys(changed).length > 0) tr.setNodeMarkup(pos, undefined, { ...tr.doc.nodeAt(pos)!.attrs, ...changed });
  }
}

/** How often `needle` occurs, counted with overlaps, up to two; and where first. */
function occurrences(text: string, needle: string): { count: number; at: number } {
  const at = text.indexOf(needle);
  if (at === -1) return { count: 0, at };
  return { count: text.indexOf(needle, at + 1) === -1 ? 1 : 2, at };
}

type Block = { index: number; from: number; to: number; at: number; md: string };
type Edit = { oldText: string; newText: string; syntax: MarkdownSyntax };

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
/** Their children only read back as part of them. */
const PARTS = new Set(["table", "tableRow", "details"]);

/** The blocks inside `parent` as markdown, with where each is in the page and in the text. */
function render(parent: PMNode, start: number, syntax: MarkdownSyntax): { text: string; blocks: Block[] } {
  const inList = LISTS.has(parent.type.name);
  const blocks: Block[] = [];
  let text = "";
  parent.forEach((node, offset, index) => {
    const attrs = parent.type.name === "orderedList" ? { ...parent.attrs, start: (Number(parent.attrs.start) || 1) + index } : parent.attrs;
    const md = tiptapToMarkdown((inList ? parent.type.create(attrs, node) : node).toJSON(), syntax.write);
    if (md === "") return;
    if (text !== "") text += inList ? "\n" : SEP;
    blocks.push({ index, from: start + offset, to: start + offset + node.nodeSize, at: text.length, md });
    text += md;
  });
  return { text, blocks };
}

/** The blocks an edit touches, their text before and after it. */
function touchedBy({ text, blocks }: ReturnType<typeof render>, at: number, { oldText, newText }: Edit) {
  const end = at + oldText.length;
  const first = blocks.findLast((b) => b.at <= at)!;
  const last = blocks.find((b) => b.at + b.md.length >= end)!;
  const before = text.slice(first.at, last.at + last.md.length);
  return { first, last, before, after: before.slice(0, at - first.at) + newText + before.slice(end - first.at) };
}

/**
 * Makes the edit in the blocks inside `parent` if their markdown reads back as
 * they are; otherwise tries inside the one block it touches. False when no part
 * of the page can take it without losing something.
 */
function editInside(tr: Transform, parent: PMNode, start: number, edit: Edit): boolean {
  if (parent.isTextblock) return editWords(tr, parent, start, edit);
  if (PARTS.has(parent.type.name)) {
    const takes: Transform[] = [];
    parent.forEach((child, offset) => {
      const attempt = new Transform(tr.doc);
      if (!child.isLeaf && editInside(attempt, child, start + offset + 1, edit)) takes.push(attempt);
    });
    if (takes.length !== 1) return false;
    for (const step of takes[0].steps) tr.step(step);
    return true;
  }

  const rendered = render(parent, start, edit.syntax);
  const hit = occurrences(rendered.text, edit.oldText);
  if (hit.count !== 1) return false;
  const { first, last, before, after } = touchedBy(rendered, hit.at, edit);
  const schema = parent.type.schema;
  const inList = LISTS.has(parent.type.name);
  const current = tr.doc.slice(first.from, last.to).content;
  /** The items of one list like `parent`, or the blocks themselves. */
  const read = (markdown: string): Fragment | null => {
    const content = parseWritten(schema, markdown, edit.syntax.read, current);
    if (!inList || content.childCount === 0) return content;
    return content.childCount === 1 && content.firstChild!.type === parent.type ? content.firstChild!.content : null;
  };
  const reread = read(before);
  let next = read(after);
  if (reread && next && linesUp(current, reread)) {
    const everything = first.index === 0 && last.index === parent.childCount - 1;
    // Removing every block still leaves a line to write on.
    if (next.size === 0 && everything && !inList) next = Fragment.from(schema.nodes.paragraph.create());
    if (next.size === 0) {
      if (everything) return false;
      tr.delete(first.from, last.to);
      return true;
    }
    const whole = parent.content.cut(0, first.from - start).append(next).append(parent.content.cut(last.to - start));
    if (parent.type.validContent(whole)) {
      applyDifference(tr, first.from, reread, next, last.to);
      return true;
    }
  }
  return first === last && !parent.child(first.index).isLeaf && editInside(tr, parent.child(first.index), first.from + 1, edit);
}

/** Replaces words inside one line, found by its plain text; everything around them stays. */
function editWords(tr: Transform, block: PMNode, start: number, { oldText, newText, syntax }: Edit): boolean {
  if (newText.includes("\n")) return false;
  const text = flat(block);
  let wanted = oldText;
  let hit = occurrences(text, wanted);
  if (hit.count === 0) {
    wanted = oldText.replace(/\\([\\`*_~[\]|@#>+\-.)<])/g, "$1");
    hit = occurrences(text, wanted);
  }
  if (hit.count !== 1 || /[\n\ufffc]/.test(wanted)) return false;
  const schema = block.type.schema;
  const from = start + hit.at;
  const parsed = parseWritten(schema, newText, syntax.read);
  const line = parsed.childCount === 1 && parsed.firstChild!.type.name === "paragraph" ? parsed.firstChild! : null;
  const written = line ? line.textContent : newText.trim();
  if (line && (line.childCount > 1 || line.firstChild!.marks.length > 0 || !line.firstChild!.isText)) {
    const [, open, close] = /^(\s*)[\s\S]*?(\s*)$/.exec(newText)!;
    const pieces = [open && schema.text(open), ...line.children, close && schema.text(close)].filter((n) => n !== "");
    tr.replaceWith(from, from + wanted.length, pieces);
    return true;
  }
  const plain = newText.replace(newText.trim(), () => written);
  let head = 0;
  while (head < wanted.length && head < plain.length && wanted[head] === plain[head]) head += 1;
  let tail = 0;
  while (tail < wanted.length - head && tail < plain.length - head && wanted[wanted.length - 1 - tail] === plain[plain.length - 1 - tail]) tail += 1;
  const [a, b] = [from + head, from + wanted.length - tail];
  const words = plain.slice(head, plain.length - tail);
  const $a = tr.doc.resolve(a);
  const marks = (a < b ? $a.marksAcross(tr.doc.resolve(b)) : null) ?? $a.marks();
  if (words) tr.replaceWith(a, b, schema.text(words, marks));
  else if (a < b) tr.delete(a, b);
  return true;
}

/** Drops what markdown cannot say and nobody sees: spaces at the ends of lines, blank lines between the blocks. */
function tidy(tr: Transform, from: number, to: number): void {
  const cuts: [number, number][] = [];
  tr.doc.forEach((node, offset) => {
    if (offset < from || offset >= to) return;
    if (node.type.name === "paragraph" && node.content.size === 0) cuts.push([offset, offset + node.nodeSize]);
  });
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    for (const m of flat(node).matchAll(/^\s+|\s+$|[^\S\n]+(?=\n)|(?<=\n)[^\S\n]+/g)) {
      if (m[0]) cuts.push([pos + 1 + m.index, pos + 1 + m.index + m[0].length]);
    }
    return false;
  });
  for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) tr.delete(a, b);
}

const SHORTER_MAX = 8;

/**
 * The same edit with less text around what differs: a whole list sent back with
 * one new word is an edit of that word. Each is still found once on the page.
 */
function* shorterEdits(page: string, { oldText, newText, syntax }: Edit): Generator<Edit> {
  let head = 0;
  while (head < oldText.length && head < newText.length && oldText[head] === newText[head]) head += 1;
  let tail = 0;
  while (tail < oldText.length - head && tail < newText.length - head && oldText[oldText.length - 1 - tail] === newText[newText.length - 1 - tail]) tail += 1;
  if (head === 0 && tail === 0) return;
  // The words that differ, whole.
  let from = head - /\S*$/.exec(oldText.slice(0, head))![0].length;
  let to = oldText.length - tail + /^\S*/.exec(oldText.slice(oldText.length - tail))![0].length;
  for (let tried = 0; tried < SHORTER_MAX; ) {
    if (from === 0 && to === oldText.length) return;
    const wanted = oldText.slice(from, to);
    if (wanted.trim() !== "" && occurrences(page, wanted).count === 1) {
      tried += 1;
      yield { oldText: wanted, newText: newText.slice(from, newText.length - (oldText.length - to)), syntax };
    }
    // One more word on each side.
    from -= /\S*\s*$/.exec(oldText.slice(0, from))![0].length;
    to += /^\s*\S*/.exec(oldText.slice(to))![0].length;
  }
}

/** Whether any word is in both. */
function sharesWords(a: string, b: string): boolean {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const known = new Set(words(a));
  return words(b).some((word) => known.has(word));
}

/** One `{old_text, new_text}` edit. Throws `DocEditError` unless `oldText` occurs exactly once and the edit changes something. */
export function applyMarkdownEdit(tr: Transform, oldText: string, newText: string, syntax: MarkdownSyntax): void {
  let wanted = oldText.replace(/\r\n?/g, "\n");
  let written = newText.replace(/\r\n?/g, "\n");
  if (wanted.trim() === "") throw new DocEditError("oldText is empty. Send the exact text to replace, or markdown to rewrite the page.");
  // Line breaks both texts share say nothing, and would pull in the block next to it.
  while (wanted.startsWith("\n") && written.startsWith("\n")) [wanted, written] = [wanted.slice(1), written.slice(1)];
  while (wanted.endsWith("\n") && written.endsWith("\n")) [wanted, written] = [wanted.slice(0, -1), written.slice(0, -1)];

  const page = render(tr.doc, 0, syntax);
  const hit = occurrences(page.text, wanted);
  if (hit.count === 0) throw new DocEditError("oldText was not found. Read the page again and copy the text exactly as it is there.");
  if (hit.count > 1) throw new DocEditError("oldText occurs more than once. Add the words around it so it matches one place.");

  const edit: Edit = { oldText: wanted, newText: written, syntax };
  const { first, last, before, after } = touchedBy(page, hit.at, edit);
  const attempt = (prepare: (attempt: Transform) => boolean): boolean => {
    const next = new Transform(tr.doc);
    if (!prepare(next)) return false;
    if (next.doc.eq(tr.doc)) {
      throw new DocEditError("This edit changes nothing on the page. A task line's title, tick, date and person are the task's: change the task itself.");
    }
    for (const step of next.steps) tr.step(step);
    return true;
  };

  if (attempt((next) => editInside(next, next.doc, 0, edit))) return;
  for (const shorter of shorterEdits(page.text, edit)) {
    if (attempt((next) => editInside(next, next.doc, 0, shorter))) return;
  }
  if (
    attempt((next) => {
      tidy(next, first.from, last.to);
      return editInside(next, next.doc, 0, edit);
    })
  ) {
    return;
  }
  // Whole blocks may go, or make room for something new. Text that is mostly kept may not be rebuilt from markdown.
  if (before === wanted && (written.trim() === "" || !sharesWords(wanted, written))) {
    const next = parseWritten(tr.doc.type.schema, after, syntax.read, tr.doc.slice(first.from, last.to).content);
    attempt((t) => {
      if (next.size === 0) t.delete(first.from, last.to);
      else replaceDiffering(t, first.from, t.doc.slice(first.from, last.to).content, next, last.to);
      return true;
    });
    return;
  }
  throw new DocEditError("This part of the page holds something markdown cannot carry, so the edit would lose it. Edit a shorter piece within one line, or remove the whole block and write it anew.");
}

/** Adds markdown as new blocks at the end of the page (an empty page is filled). */
export function appendMarkdown(tr: Transform, markdown: string, syntax: MarkdownSyntax): void {
  const content = parseWritten(tr.doc.type.schema, markdown, syntax.read);
  if (content.size === 0) return;
  const last = tr.doc.lastChild;
  const from = last && last.type.name === "paragraph" && last.content.size === 0 ? tr.doc.content.size - last.nodeSize : tr.doc.content.size;
  tr.replace(from, tr.doc.content.size, new Slice(content, 0, 0));
}
