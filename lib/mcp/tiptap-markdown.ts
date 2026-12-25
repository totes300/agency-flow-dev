/**
 * Tiptap JSON → markdown for MCP output (docs/prd-mcp.md §7: detail carries
 * the markdown body). Pure and dependency-free: Convex imports it to send
 * descriptions and comments as compact text. Covers the nodes the app's
 * editor writes (StarterKit, links, images, task lists, tables, mentions,
 * `<details>` toggles); unknown nodes fall back to their text.
 *
 * The output parses back with markdown-tiptap.ts without losing content, so
 * fetch → edit → save keeps what it does not touch: plain text is escaped
 * where it would read as markdown, mentions render as `@email` when the
 * caller knows the member's email (`@<email>` where a word touches it), images keep their title. What markdown
 * cannot carry (underline, highlight, alignment, image size) is reported by
 * `unrepresentableFormatting`, never dropped silently.
 */

import { SAFE_HREF } from "./markdown-tiptap";
import { cutText } from "../plain-line";
import { writeMention } from "./mention-handle";

type Mark = { type?: string; attrs?: Record<string, unknown> };

type Node = {
  type?: string;
  text?: string;
  marks?: Mark[];
  attrs?: Record<string, unknown>;
  content?: unknown[];
};

export type TiptapMarkdownOptions = {
  /** What a mention is written with after its `@`: the member's email, or `agent:<id>`. Without one it renders `@Label`. */
  mentionHandle?: (userId: string) => string | undefined;
  /** Pages (lib/docs/markdown.ts): the key and title of a task a line or a tag stands for. */
  taskLine?: (taskId: string) => { key: string; title: string; done: boolean } | undefined;
  /** The title of a mentioned page, for a reader who may open it. */
  pageTitle?: (docId: string) => string | undefined;
};

function children(node: Node): Node[] {
  return Array.isArray(node.content)
    ? node.content.filter((c): c is Node => c !== null && typeof c === "object")
    : [];
}

function attr(node: Node | Mark, key: string): unknown {
  return node.attrs?.[key];
}

/** What markdown-tiptap.ts reads as a mention, or on a page as a date. */
const MENTION_AFTER_AT = /^<?(?:agent:[A-Za-z0-9]{20}|\d{4}-\d\d-\d\d|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/**
 * Escapes plain text so markdown-tiptap.ts reads it back as the same text:
 * backslashes, `*`, `` ` ``, `~`, `[`, `]`, `|`, `_` at word edges and `@`
 * before an email or an agent's id (which would otherwise become a mention),
 * also when that goes on in `next`, the text that follows in another node.
 */
export function escapeMarkdownText(text: string, next = ""): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if ("\\*`~[]|".includes(ch)) out += `\\${ch}`;
    else if (ch === "_" && (!isWordChar(text[i - 1]) || !isWordChar(text[i + 1]))) out += "\\_";
    else if (ch === "@" && MENTION_AFTER_AT.test((text.slice(i + 1, i + 320) + next).slice(0, 320))) out += "\\@";
    else out += ch;
  }
  return out;
}

/** Escapes what would start a block at the beginning of a line (heading, list, quote, rule, table, toggle tag). */
function escapeLineStarts(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*-(\s*-){2,}\s*$/.test(line)) return line.replace("-", "\\-");
      return line
        .replace(/^(\s*)([#>|]|[-+](?=\s|$))/, "$1\\$2")
        .replace(/^(\s*\d{1,3})([.)])(?=\s|$)/, "$1\\$2")
        .replace(/^(\s*)(<(?=\/?(?:details|summary)\b))/i, "$1\\$2");
    })
    .join("\n");
}

/** What would end a heading's line, or start a block on the line after a break in it. */
function headingText(markdown: string): string {
  const [first, ...rest] = markdown.split("\n");
  return [first.replace(/(^|\s)(#+\s*)$/, "$1\\$2"), ...(rest.length > 0 ? [escapeLineStarts(rest.join("\n"))] : [])].join("\n");
}

/** An address as markdown-tiptap.ts reads it: whole, or as text (`tel:`) that must not become a mention. `words` is the link's text as written. */
function linkHref(href: string, words: string): string {
  const whole = href.replace(/\s/g, encodeURIComponent);
  // Longer than it reads (LINK_AT there), a link is text too.
  const tooLong = whole.replace(/\([^()]*\)/g, "x").length > 2000 || words.replace(/\\./g, "x").length > 1000;
  if (tooLong || !SAFE_HREF.test(whole)) return href.replace(/@/g, "\\@");
  return /^(?:[^()]|\([^()]*\))*$/.test(whole) ? whole : whole.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** Wraps the text between its leading and trailing spaces (`** x**` would not parse back). */
function wrap(text: string, open: string, close = open): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return match[2] === "" ? text : `${match[1]}${open}${match[2]}${close}${match[3]}`;
}

const WRITTEN_MARKS = new Set(["bold", "italic", "strike", "code", "link"]);

/** Text that only a mark markdown drops keeps apart (a comment, underline) as one: `*a**b*` would not parse back. */
function joined(nodes: Node[]): Node[] {
  const written = (node: Node) => JSON.stringify((node.marks ?? []).filter((m) => WRITTEN_MARKS.has(m.type ?? "")).map((m) => [m.type, attr(m, "href")]));
  const out: Node[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    if (last?.type === "text" && node.type === "text" && written(last) === written(node)) out[out.length - 1] = { ...last, text: `${last.text ?? ""}${node.text ?? ""}` };
    else out.push(node);
  }
  return out;
}

function applyMarks(text: string, marks: Mark[] | undefined, next: string, inTable: boolean): string {
  const code = marks?.some((m) => m.type === "code");
  // A pipe ends the cell also in code; a table reads `\|` back as one.
  const raw = code && inTable ? text.replace(/\|/g, "\\|") : text;
  if (code) {
    // Tiptap's code mark excludes the others; a fence longer than any backtick run inside.
    const longest = Math.max(0, ...(raw.match(/`+/g) ?? []).map((r) => r.length));
    const fence = "`".repeat(longest + 1);
    const pad = raw.startsWith("`") || raw.endsWith("`") ? " " : "";
    return `${fence}${pad}${raw}${pad}${fence}`;
  }
  let out = escapeMarkdownText(raw, next);
  if (!marks || marks.length === 0 || raw.trim() === "") return out;
  // The link outermost: `*a**[b](…)*` would not parse back, `*a*[*b*](…)` does.
  for (const mark of [...marks].sort((a, b) => Number(a.type === "link") - Number(b.type === "link"))) {
    switch (mark.type) {
      case "bold":
        out = wrap(out, "**");
        break;
      case "italic":
        out = wrap(out, "*");
        break;
      case "strike":
        out = wrap(out, "~~");
        break;
      case "link": {
        const href = attr(mark, "href");
        if (typeof href === "string" && href) out = wrap(out, "[", `](${linkHref(href, out)})`);
        break;
      }
    }
  }
  return out;
}

function image(node: Node): string {
  const src = attr(node, "src");
  if (typeof src !== "string" || !src) return "";
  const alt = typeof attr(node, "alt") === "string" ? (attr(node, "alt") as string) : "";
  const title = attr(node, "title");
  const titled = typeof title === "string" && title !== "" && title !== alt ? ` "${title.replace(/"/g, "'")}"` : "";
  return `![${alt.replace(/[[\]]/g, "")}](${src}${titled})`;
}

function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line, i) => (i === 0 || line === "" ? line : `${prefix}${line}`))
    .join("\n");
}

function renderer(options: TiptapMarkdownOptions) {
  let inTable = false;

  /** The words right after a node, up to the first thing that is neither text nor a mention. */
  function wordsAfter(nodes: Node[], index: number): string {
    let words = "";
    for (let i = index + 1; i < nodes.length && words.length < 320; i += 1) {
      const node = nodes[i];
      if (node.type === "text") words += node.text ?? "";
      else if (node.type === "mention") words += `@${String(attr(node, "label") ?? attr(node, "id") ?? "")}`;
      else break;
    }
    return words;
  }

  /** Inline content of a block: text with marks, mentions and hard breaks. */
  function inline(content: Node[]): string {
    const nodes = joined(content);
    /** A mention is written last: how depends on what is written on both sides of it. */
    const handles = nodes.map((node) => {
      const id = node.type === "mention" ? attr(node, "id") : undefined;
      return typeof id === "string" ? options.mentionHandle?.(id) : undefined;
    });
    const written = nodes.map((node, index) => {
      if (handles[index]) return `@${handles[index]}`;
      switch (node.type) {
        case "text":
          return applyMarks(node.text ?? "", node.marks, wordsAfter(nodes, index), inTable);
        case "mention": {
          // A name is free text: `agent:<id>` or an email in it must not become a mention.
          return escapeMarkdownText(`@${String(attr(node, "label") ?? attr(node, "id") ?? "")}`, wordsAfter(nodes, index));
        }
        case "hardBreak":
          return "  \n";
        case "image":
          return image(node);
        case "dateMention":
          return `@${String(attr(node, "date") ?? "")}`;
        case "pageMention": {
          const docId = String(attr(node, "docId") ?? "");
          return `[${escapeMarkdownText(options.pageTitle?.(docId) || "Page")}](doc:${docId})`;
        }
        case "citation":
          return `[^${String(attr(node, "line") ?? "")}]`;
        case "taskTag": {
          const task = options.taskLine?.(String(attr(node, "taskId") ?? ""));
          return task ? `[${task.key}](task:${task.key})` : "";
        }
        default:
          return inline(children(node));
      }
    });
    // Last first, so what follows a mention is there already.
    let out = "";
    for (let i = written.length - 1; i >= 0; i -= 1) {
      const handle = handles[i];
      let before = i - 1;
      while (before >= 0 && written[before] === "") before -= 1;
      const text = handle
        ? writeMention(handle, written[before] ?? "", out)
        : nodes[i].type === "dateMention" && (isWordChar(written[before]?.at(-1)) || /^\d/.test(out))
          ? written[i].replace(/^@(.*)$/, "@<$1>")
          : written[i];
      // "!" before a link would read as an image.
      out = (text.endsWith("!") && out.startsWith("[") ? `${text.slice(0, -1)}\\!` : text) + out;
    }
    return out;
  }

  function listItems(node: Node, marker: (index: number) => string): string {
    return children(node)
      .map((item, i) => {
        const m = marker(i);
        const body = blocks(children(item)).join("\n");
        return `${m}${indent(body, " ".repeat(m.length))}`;
      })
      .join("\n");
  }

  function table(node: Node): string {
    inTable = true;
    const rows = children(node).map((row) =>
      children(row).map((cell) => blocks(children(cell)).join(" ").replace(/(?<!\\)\|/g, "\\|").replace(/\n/g, " ")),
    );
    inTable = false;
    if (rows.length === 0) return "";
    const width = Math.max(...rows.map((r) => r.length));
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
    return [line(rows[0]), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n");
  }

  /** A toggle in the `<details>` form markdown-tiptap.ts reads back (`open` kept). */
  function details(node: Node): string {
    const parts = children(node);
    const summary = parts.find((c) => c.type === "detailsSummary");
    const body = blocks(parts.filter((c) => c !== summary).flatMap((c) => (c.type === "detailsContent" ? children(c) : [c])));
    const open = attr(node, "open") === true ? "<details open>" : "<details>";
    const title = `<summary>${inline(children(summary ?? {})).replace(/\s*\n\s*/g, " ")}</summary>`;
    return body.length > 0 ? `${open}\n${title}\n\n${body.join("\n\n")}\n</details>` : `${open}\n${title}\n</details>`;
  }

  function block(node: Node): string {
    switch (node.type) {
      case "paragraph":
        // Spaces before it say nothing to a reader of markdown but where it belongs: after a list, or as an item's text, they move it.
        return escapeLineStarts(inline(children(node)).trimStart());
      case "heading": {
        const level = Number(attr(node, "level")) || 1;
        return `${"#".repeat(Math.min(Math.max(level, 1), 6))} ${headingText(inline(children(node)))}`;
      }
      case "bulletList":
        return listItems(node, () => "- ");
      case "orderedList": {
        const start = Number(attr(node, "start")) || 1;
        return listItems(node, (i) => `${start + i}. `);
      }
      case "taskList":
        return children(node)
          .map((item) => {
            const taskId = attr(item, "taskId");
            const task = typeof taskId === "string" ? options.taskLine?.(taskId) : undefined;
            if (task) {
              // The line is the task: its title comes from the task, what is under it from the page.
              const rest = blocks(children(item).slice(1)).map((b) => `\n  ${indent(b, "  ")}`).join("");
              return `- [${task.done ? "x" : " "}] ${`${task.key} ${escapeMarkdownText(task.title)}`.trimEnd()}${rest}`;
            }
            const box = attr(item, "checked") === true ? "- [x] " : "- [ ] ";
            // Words that start with a task's key are no line of that task.
            const words = blocks(children(item)).join("\n");
            const text = options.taskLine ? words.replace(/^([A-Z][A-Z0-9]{0,15})-(?=\d)/, "$1\\-") : words;
            return `${box}${indent(text, "  ")}`;
          })
          .join("\n");
      case "blockquote":
        return blocks(children(node))
          .join("\n\n")
          .split("\n")
          .map((line) => (line ? `> ${line}` : ">"))
          .join("\n");
      case "callout":
        return ["[!NOTE]", ...blocks(children(node)).join("\n\n").split("\n")]
          .map((line) => (line ? `> ${line}` : ">"))
          .join("\n");
      case "codeBlock": {
        const language = attr(node, "language");
        const code = children(node).map((c) => c.text ?? "").join("");
        const longest = Math.max(2, ...(code.match(/^ {0,3}`+/gm) ?? []).map((r) => r.trim().length));
        const fence = "`".repeat(longest + 1);
        return `${fence}${typeof language === "string" && /^[\w+#.-]*$/.test(language) ? language : ""}\n${code}\n${fence}`;
      }
      case "horizontalRule":
        return "---";
      case "image":
        return image(node);
      case "table":
        return table(node);
      case "details":
        return details(node);
      case "detailsSummary":
        // Only reached outside a details node: keep the title as text.
        return escapeLineStarts(inline(children(node)));
      case "detailsContent":
        return blocks(children(node)).join("\n\n");
      default:
        // Unknown block (or a bare inline node at block level): keep its text.
        return node.type === "text" || node.type === "mention" ? inline([node]) : blocks(children(node)).join("\n\n");
    }
  }

  function blocks(nodes: Node[]): string[] {
    return nodes.map(block).filter((text) => text.trim() !== "");
  }

  return { blocks };
}

/** Markdown for a Tiptap document (or any node); "" when empty or malformed. */
export function tiptapToMarkdown(content: unknown, options: TiptapMarkdownOptions = {}): string {
  if (!content || typeof content !== "object") return "";
  const node = content as Node;
  const { blocks } = renderer(options);
  const parts = node.type === "doc" ? blocks(children(node)) : blocks([node]);
  const text = parts.join("\n\n").trim();
  // An empty last item is "- ", an empty last heading "## ": without its space it would read back as text.
  return /(?:^|\n)(?:[ >]|- |\d{1,3}\. )*(?:-|\d{1,3}\.|#{1,6})$/.test(text) ? `${text} ` : text;
}

/**
 * Formatting in `content` that markdown (and so an MCP rewrite) cannot
 * carry: underline, highlight, text alignment, image size, lines inside a
 * table cell, and images not
 * on this workspace's storage (`imageSrcPrefixes`). Labels, sorted.
 */
export function unrepresentableFormatting(content: unknown, options: { imageSrcPrefixes?: readonly string[] } = {}): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, inCell = false) => {
    if (!value || typeof value !== "object") return;
    const node = value as Node;
    for (const mark of node.marks ?? []) {
      if (mark.type === "underline") found.add("underline");
      if (mark.type === "highlight") found.add("highlight");
    }
    const align = attr(node, "textAlign");
    if (typeof align === "string" && align !== "left") found.add("text alignment");
    if (node.type === "image") {
      if (attr(node, "width") != null || attr(node, "height") != null) found.add("image size");
      const src = attr(node, "src");
      const prefixes = options.imageSrcPrefixes ?? [];
      if (typeof src !== "string" || !prefixes.some((p) => src.startsWith(p))) found.add("external images");
    }
    const cell = inCell || node.type === "tableCell" || node.type === "tableHeader";
    if (cell && ["hardBreak", "bulletList", "orderedList", "taskList"].includes(node.type ?? "")) found.add("lines inside a table cell");
    for (const child of children(node)) walk(child, cell);
  };
  walk(content);
  return [...found].sort();
}

/** The user ids of every mention in `content` (for resolving their emails first). */
export function mentionedUserIds(content: unknown): string[] {
  const ids = new Set<string>();
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as Node;
    const id = attr(node, "id");
    if (node.type === "mention" && typeof id === "string" && id) ids.add(id);
    for (const child of children(node)) walk(child);
  };
  walk(content);
  return [...ids];
}

/**
 * Caps text at `max` characters on a line boundary where possible.
 * `truncated` lets the renderer say so: MCP output is never clipped silently.
 */
export function capText(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = cutText(text, max);
  const lastBreak = cut.lastIndexOf("\n");
  return { text: (lastBreak > max * 0.6 ? cut.slice(0, lastBreak) : cut).trimEnd(), truncated: true };
}
