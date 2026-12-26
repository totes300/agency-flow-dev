/**
 * Markdown → Tiptap JSON for MCP writes (docs/prd-mcp.md §6: descriptions
 * and comments are written as markdown). The inverse of tiptap-markdown.ts
 * for the subset the app's editor stores, so text written through MCP looks
 * like text typed in the app. Pure and dependency-free: Convex imports it.
 *
 * Supported:
 * - blocks: paragraphs (a single line break is a hard break), `#` headings
 *   (levels 1–3, as the editor; deeper ones become level 3), `-` / `*` /
 *   `+` bullet lists, `1.` ordered lists (1–3 digit starts, so "2026." stays
 *   text), `- [ ]` / `- [x]` task lists (when every item is one), nested
 *   lists (indent by two or more spaces), ``` / ~~~ fenced code blocks with
 *   a language, `>` blockquotes, `---` rules, GFM tables (first row =
 *   header cells), `![alt](src "title")` images alone on a line whose
 *   src is on this workspace's storage (`options.imageSrcPrefixes`), and
 *   `<details>` toggles: `<details>` or `<details open>` alone on a line,
 *   then `<summary>Title</summary>` (own line or right after the opening
 *   tag), markdown content (parsed with these same rules, so checklists and
 *   nested toggles work), then `</details>` alone on a line. A `<details>`
 *   without its summary or closing tag stays text;
 * - inline: `**bold**` / `__bold__`, `*italic*` / `_italic_`, `~~strike~~`,
 *   `` `code` ``, `[text](https://…)` links (http, https and mailto only),
 *   `\` escapes, and `@email` / `@agent:<id>` mentions when the caller resolves them
 *   (`options.mention`) — otherwise the text stays as written. `@<email>` and
 *   `@<agent:<id>>` are the same where a word touches them (mention-handle.ts).
 * Anything else (other images, HTML) stays as plain text. Container nesting
 * deeper than `MARKDOWN_MAX_DEPTH` throws `MarkdownTooDeepError`. Parsing is
 * linear in the input: failed delimiter searches are remembered.
 */

import { readMention } from "./mention-handle";

/** Blockquote / list nesting accepted (the editor's own content limit is 24 levels). */
export const MARKDOWN_MAX_DEPTH = 24;

export class MarkdownTooDeepError extends Error {
  constructor() {
    super(`Markdown nests quotes or lists more than ${MARKDOWN_MAX_DEPTH} levels deep. Flatten it.`);
    this.name = "MarkdownTooDeepError";
  }
}

export type TiptapMark = { type: string; attrs?: Record<string, unknown> };

export type TiptapNode = {
  type: string;
  text?: string;
  marks?: TiptapMark[];
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
};

export type TiptapDoc = { type: "doc"; content: TiptapNode[] };

/** The member an `@email` mention points at (the app's mention node attrs). */
export type MentionTarget = { id: string; label: string };

export type MarkdownToTiptapOptions = {
  /**
   * Resolves an `@email` (lowercased) to a member, or `agent:<id>` to a
   * coworker agent; null keeps the text.
   * Called once per mention outside code, in document order.
   */
  mention?: (email: string) => MentionTarget | null;
  /** Image srcs that become image nodes (this workspace's storage); others stay text. */
  imageSrcPrefixes?: readonly string[];
  /**
   * The syntax only pages have (lib/docs/markdown.ts); absent for descriptions
   * and comments. `- [ ] FERN-17 …` is that task's line, `[FERN-17](task:FERN-17)`
   * its tag, `@2027-01-08` a date, `[Title](doc:<id>)` a page, `[^12]` a line of
   * the transcript and `> [!NOTE]` a callout.
   */
  page?: {
    /** The task a key names, or null to keep the text. */
    task: (key: string) => string | null;
    /** Whether this is a page (its title is never stored); otherwise the text stays. */
    doc: (id: string) => boolean;
  };
};

const TASK_KEY_LINE = /^([A-Z][A-Z0-9]{0,15}-\d{1,9})(?=\s|$)/;
const DATE_AT = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
// `[^]`: a line may hold U+2028, which `.` does not match.
const HEADING = /^ {0,3}(#{1,6})\s+([^]*)$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?([^]*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+([^]*)$/;
const ITEM_MARKERS = /^\s*(?:(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?)+/;
const TASK_PREFIX = /^\[([ xX])\](?:\s+([^]*))?$/;
const IMAGE_LINE = /^\s*!\[([^\]\n]{0,500})\]\((\S{1,2000}?)(?: "([^"\n]{0,500})")?\)\s*$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
/** The same with one or two dashes, which GFM allows too: only with pipes, and as many cells as the header has. */
const SHORT_DELIMITER = /^\s*\|\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TABLE_ROW = /^\s*\|/;
export const SAFE_HREF = /^(https?:\/\/|mailto:)[^\s<>]+$/i;
/** `[text](href)`: the text may hold `\]`, the address a pair of brackets, as many of Wikipedia's do. */
const LINK_AT = /^\[((?:\\.|[^\]\\\n]){1,1000})\]\(((?:[^()\s]|\([^()\s]{0,2000}\)|\(){1,2000})\)/;
const ESCAPABLE = /[\\`*_{}[\]()#+\-.!~>|@<]/;
/** `<details>` / `<details open>` alone on a line, optionally followed by its summary. */
const DETAILS_OPEN = /^ {0,3}<details(\s+open(?:="[^"]*")?)?\s*>\s*(?:<summary>([^]*)<\/summary>\s*)?$/i;
const DETAILS_CLOSE = /^ {0,3}<\/details>\s*$/i;
const SUMMARY_LINE = /^ {0,3}<summary>([^]*)<\/summary>\s*$/i;

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function leadingSpaces(line: string): number {
  return line.length - line.trimStart().length;
}

function isBlockStart(line: string): boolean {
  return (
    FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || DETAILS_OPEN.test(line)
  );
}

function isTableStart(lines: string[], i: number): boolean {
  if (!TABLE_ROW.test(lines[i]) || i + 1 >= lines.length) return false;
  const next = lines[i + 1];
  return TABLE_DELIMITER.test(next) || (SHORT_DELIMITER.test(next) && tableCells(next).length === tableCells(lines[i]).length);
}

// ─── Inline ──────────────────────────────────────────────────────────────────

function sameMarks(a: TiptapMark[] | undefined, b: TiptapMark[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function pushText(out: TiptapNode[], text: string, marks: TiptapMark[]): void {
  if (text === "") return;
  const last = out[out.length - 1];
  if (last && last.type === "text" && sameMarks(last.marks, marks)) {
    last.text += text;
    return;
  }
  out.push(marks.length > 0 ? { type: "text", text, marks: [...marks] } : { type: "text", text });
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/**
 * Index of a closing `delim` after `from` that ends a non-empty,
 * non-space-padded span; -1 if none. `failed` remembers, per delimiter, the
 * earliest `from` that found nothing: every later search would fail too
 * (its candidates are a subset), so it returns at once — linear overall.
 */
function findClosing(text: string, from: number, delim: string, failed: Map<string, number>): number {
  const knownFail = failed.get(delim);
  if (knownFail !== undefined && from >= knownFail) return -1;
  const found = scanClosing(text, from, delim, failed);
  if (found === -1) failed.set(delim, Math.min(from, knownFail ?? from));
  return found;
}

/**
 * Skips escapes and code. A run longer than `delim` closes two marks: which
 * end of it is this one's depends on whether the other mark was opened inside.
 */
function scanClosing(text: string, from: number, delim: string, failed: Map<string, number>): number {
  const [ch, size] = [delim[0], delim.length];
  let otherOpen = false;
  for (let k = from; k < text.length; ) {
    if (text[k] === "\\") {
      k += 2;
      continue;
    }
    if (text[k] === "`") {
      const code = codeAt(text, k, failed);
      k = code ? code.end : k + runLength(text, k);
      continue;
    }
    if (text[k] !== ch) {
      k += 1;
      continue;
    }
    const run = runLength(text, k);
    const at = run > size && size < 3 && ch !== "~" && otherOpen ? k + Math.min(run, 3) - size : k;
    const other = size < 3 && run === 3 - size;
    if (other) otherOpen = !otherOpen;
    else if (run >= size && at > from && !/\s/.test(text[k - 1]) && !(delim === "_" && isWordChar(text[at + 1]))) return at;
    k += run;
  }
  return -1;
}

/** How often the character at `at` is repeated from there. */
function runLength(text: string, at: number): number {
  let end = at + 1;
  while (text[end] === text[at]) end += 1;
  return end - at;
}

/** The code span that opens at `at`, up to a run of as many backticks; null when nothing closes it. */
function codeAt(text: string, at: number, failed: Map<string, number>): { code: string; end: number } | null {
  const size = runLength(text, at);
  const key = `code:${size}`;
  if (at >= (failed.get(key) ?? Infinity)) return null;
  for (let k = text.indexOf("`", at + size); k !== -1; ) {
    const run = runLength(text, k);
    if (run === size) return { code: text.slice(at + size, k), end: k + size };
    k = text.indexOf("`", k + run);
  }
  failed.set(key, at);
  return null;
}

function parseInline(text: string, marks: TiptapMark[], options: MarkdownToTiptapOptions, out: TiptapNode[] = []): TiptapNode[] {
  const failed = new Map<string, number>();
  let buffer = "";
  const flush = () => {
    pushText(out, buffer, marks);
    buffer = "";
  };
  const withMark = (mark: TiptapMark) => [...marks, mark];

  let p = 0;
  while (p < text.length) {
    const ch = text[p];
    const rest = text.slice(p);

    if (ch === "\\" && p + 1 < text.length && ESCAPABLE.test(text[p + 1])) {
      buffer += text[p + 1];
      p += 2;
      continue;
    }
    if (ch === "\n") {
      flush();
      out.push({ type: "hardBreak" });
      p += 1;
      continue;
    }
    if (ch === "`") {
      const span = codeAt(text, p, failed);
      if (span) {
        const { code } = span;
        flush();
        // Tiptap's code mark excludes every other mark.
        pushText(out, code.length > 1 && code.startsWith(" ") && code.endsWith(" ") ? code.slice(1, -1) : code, [{ type: "code" }]);
        p = span.end;
        continue;
      }
      const run = runLength(text, p);
      buffer += "`".repeat(run);
      p += run;
      continue;
    }
    if (ch === "!" && text[p + 1] === "[") {
      // Images are not written through MCP: keep `![alt](src)` as text.
      const image = /^!\[[^\]\n]{0,500}\]\([^)\s]{0,2000}\)/.exec(rest);
      if (image) {
        buffer += image[0];
        p += image[0].length;
        continue;
      }
    }
    if (ch === "[") {
      const link = LINK_AT.exec(rest);
      const node = link && options.page ? pageLink(link[2], options.page) : null;
      if (link && node) {
        flush();
        out.push(node);
        p += link[0].length;
        continue;
      }
      const cite = options.page ? /^\[\^(\d{1,6})\]/.exec(rest) : null;
      if (cite) {
        flush();
        out.push({ type: "citation", attrs: { line: cite[1] } });
        p += cite[0].length;
        continue;
      }
      if (link && SAFE_HREF.test(link[2])) {
        flush();
        parseInline(link[1], withMark({ type: "link", attrs: { href: link[2] } }), options, out);
        p += link[0].length;
        continue;
      }
    }
    if (rest.startsWith("***") && !/[\s*]/.test(text[p + 3] ?? " ")) {
      const close = findClosing(text, p + 3, "***", failed);
      if (close !== -1) {
        flush();
        parseInline(text.slice(p + 3, close), [...marks, { type: "bold" }, { type: "italic" }], options, out);
        p = close + 3;
        continue;
      }
    }
    const double = rest.startsWith("**") ? "**" : rest.startsWith("__") ? "__" : rest.startsWith("~~") ? "~~" : null;
    if (double && !/\s/.test(text[p + 2] ?? " ") && !(double === "__" && isWordChar(text[p - 1]))) {
      const close = findClosing(text, p + 2, double, failed);
      if (close !== -1) {
        flush();
        parseInline(text.slice(p + 2, close), withMark({ type: double === "~~" ? "strike" : "bold" }), options, out);
        p = close + 2;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && !/\s/.test(text[p + 1] ?? " ") && !(ch === "_" && isWordChar(text[p - 1]))) {
      const close = findClosing(text, p + 1, ch, failed);
      if (close !== -1) {
        flush();
        parseInline(text.slice(p + 1, close), withMark({ type: "italic" }), options, out);
        p = close + 1;
        continue;
      }
    }
    if (ch === "@" && options.page) {
      // `@<2027-01-08>` is the same where a word touches it, as for mentions.
      const closed = text[p + 1] === "<";
      const date = closed || !isWordChar(text[p - 1]) ? DATE_AT.exec(text.slice(p + 1 + Number(closed), p + 13)) : null;
      if (date && (!closed || text[p + 2 + date[0].length] === ">")) {
        flush();
        out.push({ type: "dateMention", attrs: { date: date[0] } });
        p += 1 + date[0].length + (closed ? 2 : 0);
        continue;
      }
    }
    if (ch === "@" && options.mention) {
      const read = readMention(text, p);
      const target = read && options.mention(read.handle);
      if (read && target) {
        flush();
        out.push({ type: "mention", attrs: { id: target.id, label: target.label } });
        p += read.length;
        continue;
      }
    }
    buffer += ch;
    p += 1;
  }
  flush();
  return out;
}

/** `doc:<id>` and `task:<key>` links of a page; null when the target is unknown. */
function pageLink(href: string, page: NonNullable<MarkdownToTiptapOptions["page"]>): TiptapNode | null {
  if (href.startsWith("doc:")) {
    const docId = href.slice(4);
    return page.doc(docId) ? { type: "pageMention", attrs: { docId } } : null;
  }
  if (href.startsWith("task:")) {
    const taskId = page.task(href.slice(5));
    return taskId === null ? null : { type: "taskTag", attrs: { taskId } };
  }
  return null;
}

/** A paragraph-like block's inline content: lines joined by hard breaks. */
function inlineBlock(type: string, lines: string[], options: MarkdownToTiptapOptions, attrs?: Record<string, unknown>): TiptapNode {
  const text = lines.map((l) => l.replace(/(\s{2,}|\\)$/, "").trim()).join("\n");
  const content = parseInline(text, [], options);
  const node: TiptapNode = { type };
  if (attrs) node.attrs = attrs;
  if (content.length > 0) node.content = content;
  return node;
}

// ─── Blocks ──────────────────────────────────────────────────────────────────

/** A list item's blocks; Tiptap list items start with a paragraph. */
function itemContent(blocks: TiptapNode[]): TiptapNode[] {
  if (blocks.length === 0 || blocks[0].type !== "paragraph") return [{ type: "paragraph" }, ...blocks];
  return blocks;
}

/** Parses the list starting at `start`; returns the node and the next line index. */
function parseList(lines: string[], start: number, options: MarkdownToTiptapOptions, depth: number): [TiptapNode, number] {
  const first = LIST_ITEM.exec(lines[start])!;
  const indent = first[1].length;
  const ordered = /^\d/.test(first[2]);
  const checklist = TASK_PREFIX.test(first[3]);
  const items: string[][] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_ITEM.exec(lines[i]);
    if (!m || m[1].length < indent || m[1].length >= indent + 2 || /^\d/.test(m[2]) !== ordered) break;
    const contentIndent = m[0].length - m[3].length;
    const body = [m[3]];
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        let j = i;
        while (j < lines.length && isBlank(lines[j])) j += 1;
        if (j < lines.length && leadingSpaces(lines[j]) >= indent + 2) {
          body.push("");
          i += 1;
          continue;
        }
        break;
      }
      const lead = leadingSpaces(line);
      if (lead >= indent + 2) {
        body.push(line.slice(Math.min(lead, contentIndent)));
        i += 1;
        continue;
      }
      // A lazy continuation line of the item's paragraph.
      if (!isBlockStart(line) && !isBlank(body[body.length - 1])) {
        body.push(line.trim());
        i += 1;
        continue;
      }
      break;
    }
    items.push(body);
    // Blank lines between items of the same list (a loose list). Bullets and a
    // checklist after a blank line are two lists.
    let j = i;
    while (j < lines.length && isBlank(lines[j])) j += 1;
    const next = j < lines.length ? LIST_ITEM.exec(lines[j]) : null;
    if (j > i && next && next[1].length >= indent && next[1].length < indent + 2 && /^\d/.test(next[2]) === ordered && TASK_PREFIX.test(next[3]) === checklist) {
      i = j;
    }
  }

  const tasks = !ordered && items.every((body) => TASK_PREFIX.test(body[0]));
  if (tasks) {
    return [
      {
        type: "taskList",
        content: items.map((body) => {
          const [, mark, text = ""] = TASK_PREFIX.exec(body[0])!;
          const key = options.page ? TASK_KEY_LINE.exec(text)?.[1] : undefined;
          const taskId = key ? options.page!.task(key) : null;
          if (taskId !== null) {
            // The rest of the line is the task's title, which the page never stores.
            const inside = parseBlocks(body.slice(1), options, depth + 1);
            return { type: "taskItem", attrs: { checked: false, taskId }, content: [{ type: "paragraph" }, ...inside] };
          }
          return {
            type: "taskItem",
            attrs: { checked: mark.toLowerCase() === "x" },
            content: itemContent(parseBlocks([text, ...body.slice(1)], options, depth + 1)),
          };
        }),
      },
      i,
    ];
  }
  const listItems = items.map((body) => ({ type: "listItem", content: itemContent(parseBlocks(body, options, depth + 1)) }));
  const node: TiptapNode = ordered
    ? { type: "orderedList", attrs: { start: Number.parseInt(first[2], 10) || 1 }, content: listItems }
    : { type: "bulletList", content: listItems };
  return [node, i];
}

/** GFM table cells of one row: split on unescaped pipes, outer pipes dropped. An escaped one is a pipe, also in code. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function parseTable(lines: string[], start: number, options: MarkdownToTiptapOptions): [TiptapNode, number] {
  const header = tableCells(lines[start]);
  const rows: string[][] = [];
  let i = start + 2;
  while (i < lines.length && TABLE_ROW.test(lines[i])) {
    rows.push(tableCells(lines[i]));
    i += 1;
  }
  const width = Math.max(header.length, ...rows.map((r) => r.length));
  const cell = (type: string, text: string | undefined): TiptapNode => ({
    type,
    content: [inlineBlock("paragraph", [text ?? ""], options)],
  });
  const row = (type: string, cells: string[]): TiptapNode => ({
    type: "tableRow",
    content: Array.from({ length: width }, (_, c) => cell(type, cells[c])),
  });
  return [{ type: "table", content: [row("tableHeader", header), ...rows.map((r) => row("tableCell", r))] }, i];
}

/** An image node for a line holding only an image on the workspace's storage; else null. */
function imageBlock(line: string, options: MarkdownToTiptapOptions): TiptapNode | null {
  const match = IMAGE_LINE.exec(line);
  if (!match) return null;
  const [, alt, src, title] = match;
  if (!(options.imageSrcPrefixes ?? []).some((prefix) => src.startsWith(prefix))) return null;
  return { type: "image", attrs: { src, alt: alt || null, title: title ?? (alt || null) } };
}

/**
 * The toggle starting at `start` (a DETAILS_OPEN line) and the next line
 * index, or null when it is malformed — no `<summary>` first, or no
 * `</details>` of its own — so the caller keeps the lines as text. Nested
 * toggles are matched by depth; fenced code inside is skipped over.
 */
function parseDetails(lines: string[], start: number, options: MarkdownToTiptapOptions, depth: number): [TiptapNode, number] | null {
  const open = DETAILS_OPEN.exec(lines[start])!;
  let i = start + 1;
  let summary = open[2];
  if (summary === undefined) {
    while (i < lines.length && isBlank(lines[i])) i += 1;
    const line = i < lines.length ? SUMMARY_LINE.exec(lines[i]) : null;
    if (!line) return null;
    summary = line[1];
    i += 1;
  }

  let nested = 0;
  let fence: string | null = null;
  /** Where the text of the list item starts that the fence began; 0 outside a list. */
  let inItem = 0;
  let close = -1;
  for (let j = i; j < lines.length; j += 1) {
    const line = lines[j];
    // The item ends, and its fence with it, at a line that does not reach its text.
    if (fence && inItem && !isBlank(line) && line.search(/\S/) < inItem) fence = null;
    // A list item can begin with a fence; its closing one is then indented as deep as the item.
    const fenceMatch: RegExpExecArray | null = FENCE.exec(fence && inItem ? line.trimStart() : line) ?? (fence ? null : FENCE.exec(line.replace(ITEM_MARKERS, "")));
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length && fenceMatch[2] === "") fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      // The checkbox belongs to the text: what follows is indented as deep as the marker.
      inItem = FENCE.test(line) ? 0 : ITEM_MARKERS.exec(line)![0].replace(/\[[ xX]\]\s+/g, "").trimEnd().length + 1;
      continue;
    }
    if (DETAILS_OPEN.test(line)) nested += 1;
    else if (DETAILS_CLOSE.test(line)) {
      if (nested === 0) {
        close = j;
        break;
      }
      nested -= 1;
    }
  }
  if (close === -1) return null;

  // The summary is one line of text (with marks); the editor's summary node holds text only.
  const summaryNodes = parseInline(summary.trim(), [], { ...options, mention: undefined }).filter((n) => n.type === "text");
  const summaryNode: TiptapNode = { type: "detailsSummary" };
  if (summaryNodes.length > 0) summaryNode.content = summaryNodes;
  const content = parseBlocks(lines.slice(i, close), options, depth + 1);
  return [
    {
      type: "details",
      attrs: { open: open[1] !== undefined },
      content: [summaryNode, { type: "detailsContent", content: content.length > 0 ? content : [{ type: "paragraph" }] }],
    },
    close + 1,
  ];
}

function parseBlocks(lines: string[], options: MarkdownToTiptapOptions, depth = 0): TiptapNode[] {
  if (depth > MARKDOWN_MAX_DEPTH) throw new MarkdownTooDeepError();
  const out: TiptapNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const code: string[] = [];
      i += 1;
      while (i < lines.length) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) {
          i += 1;
          break;
        }
        code.push(lines[i]);
        i += 1;
      }
      const text = code.join("\n");
      const node: TiptapNode = { type: "codeBlock", attrs: { language: fence[2] || null } };
      if (text !== "") node.content = [{ type: "text", text }];
      out.push(node);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const text = heading[2].replace(/\s+#+\s*$/, "").replace(/^#+$/, "");
      out.push(inlineBlock("heading", [text], options, { level: Math.min(heading[1].length, 3) }));
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      out.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        quoted.push(QUOTE.exec(lines[i])![1]);
        i += 1;
      }
      const callout = options.page !== undefined && /^\[!\w+\]\s*$/.test(quoted[0]);
      const content = parseBlocks(callout ? quoted.slice(1) : quoted, options, depth + 1);
      if (callout) {
        out.push({ type: "callout", content: content.length > 0 ? content : [{ type: "paragraph" }] });
        continue;
      }
      out.push(content.length > 0 ? { type: "blockquote", content } : { type: "blockquote", content: [{ type: "paragraph" }] });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const [list, next] = parseList(lines, i, options, depth);
      out.push(list);
      i = next;
      continue;
    }

    if (isTableStart(lines, i)) {
      const [table, next] = parseTable(lines, i, options);
      out.push(table);
      i = next;
      continue;
    }

    const imageNode = imageBlock(line, options);
    if (imageNode) {
      out.push(imageNode);
      i += 1;
      continue;
    }

    if (DETAILS_OPEN.test(line)) {
      const details = parseDetails(lines, i, options, depth);
      if (details) {
        out.push(details[0]);
        i = details[1];
        continue;
      }
      // Malformed: the line stays text, as below.
    }

    const paragraph: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && (paragraph.length === 0 || !(isBlockStart(lines[i]) || isTableStart(lines, i) || imageBlock(lines[i], options)))) {
      paragraph.push(lines[i]);
      i += 1;
    }
    out.push(inlineBlock("paragraph", paragraph, options));
  }
  return out;
}

/** The Tiptap document for `markdown`; an empty document for blank input. */
export function markdownToTiptap(markdown: string, options: MarkdownToTiptapOptions = {}): TiptapDoc {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  return { type: "doc", content: parseBlocks(lines, options) };
}

/** Every `@email` (lowercased) and `@agent:<id>` mention outside code, without the `@`, deduplicated, in document order. */
export function markdownMentions(markdown: string): string[] {
  const emails: string[] = [];
  markdownToTiptap(markdown, {
    mention: (email) => {
      if (!emails.includes(email)) emails.push(email);
      return null;
    },
  });
  return emails;
}

/** Whether a converted document holds no visible content. */
export function isEmptyTiptapDoc(doc: TiptapDoc): boolean {
  return doc.content.every((node) => node.type === "paragraph" && (node.content ?? []).length === 0);
}
