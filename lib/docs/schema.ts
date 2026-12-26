/**
 * The text model of a page (docs/prd-docs.md §4, §5), shared by the editor and
 * the server. The server checks every edit against it, so it holds no React and
 * no browser code; the editor adds node views and menus to the same nodes.
 *
 * What a page has beyond a task description:
 * - `taskItem.taskId`: this line IS that task. Its own first paragraph stays
 *   empty; title, status, date and assignee are read from the task.
 * - `taskTag`: the small tag after text a task was made from.
 * - `dateMention`, `pageMention`, `callout`, `citation` (a transcript line).
 * - `comment` marks: the words a thread is about.
 */
import { Mark, Node, getSchema, mergeAttributes, type Extensions } from "@tiptap/core";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import StarterKit from "@tiptap/starter-kit";
import type { Schema } from "@tiptap/pm/model";
import { Mention } from "../mention-node";

/** An attribute that must be a string or absent: checked by `doc.check()` on the server. */
const stringAttr = (name: string) => ({
  default: null as string | null,
  validate: "string|null",
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`),
  renderHTML: (attrs: Record<string, unknown>) =>
    typeof attrs[camel(name)] === "string" ? { [`data-${name}`]: attrs[camel(name)] as string } : {},
});

const camel = (name: string) => name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** A checkbox, or (with `taskId`) the line of a real task. */
export const DocTaskItem = TaskItem.extend({
  addAttributes() {
    return { ...this.parent?.(), taskId: { ...stringAttr("task-id"), keepOnSplit: false } };
  },
}).configure({ nested: true });

/** The tag after the words a task was made from. */
export const TaskTag = Node.create({
  name: "taskTag",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { taskId: stringAttr("task-id") };
  },
  parseHTML: () => [{ tag: "span[data-type=task-tag]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes({ "data-type": "task-tag" }, HTMLAttributes)],
});

export const DateMention = Node.create({
  name: "dateMention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { date: stringAttr("date") };
  },
  parseHTML: () => [{ tag: "span[data-type=date-mention]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    mergeAttributes({ "data-type": "date-mention" }, HTMLAttributes),
    String(node.attrs.date ?? ""),
  ],
  renderText: ({ node }) => String(node.attrs.date ?? ""),
});

/** Only the page's id: its title is looked up for each reader, who may not be allowed to know it. */
export const PageMention = Node.create({
  name: "pageMention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { docId: stringAttr("doc-id") };
  },
  parseHTML: () => [{ tag: "span[data-type=page-mention]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes({ "data-type": "page-mention" }, HTMLAttributes), "Page"],
  renderText: () => "",
});

/** A number in a call summary that leads to a line of the transcript (from 1). */
export const Citation = Node.create({
  name: "citation",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { line: stringAttr("line") };
  },
  parseHTML: () => [{ tag: "sup[data-type=citation]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "sup",
    mergeAttributes({ "data-type": "citation" }, HTMLAttributes),
    String(node.attrs.line ?? ""),
  ],
  renderText: () => "",
});

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML: () => [{ tag: "aside[data-type=callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["aside", mergeAttributes({ "data-type": "callout" }, HTMLAttributes), 0],
});

/** The words of a comment thread. Several threads may cover the same words. */
export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",
  addAttributes() {
    return { threadId: stringAttr("thread-id") };
  },
  parseHTML: () => [{ tag: "span[data-thread-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes({ class: "doc-comment" }, HTMLAttributes), 0],
});

/** An image carries its thread itself: marks only exist on text. */
export const DocImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), threadId: stringAttr("thread-id") };
  },
}).configure({ allowBase64: false });

/**
 * The page's nodes and marks. `replace` swaps an extension for the editor's own
 * version of the same name (with a node view), so both sides keep one schema.
 */
export function docExtensions(replace: Extensions = []): Extensions {
  const base: Extensions = [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"] },
    }),
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    Highlight.configure({ multicolor: true }),
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    DocTaskItem,
    DocImage,
    // Not in the page's menus (§5 "Left out"), but text pasted from a task may hold one.
    Details.configure({ persist: true, openClassName: "is-open" }),
    DetailsSummary,
    DetailsContent,
    Mention.configure({ HTMLAttributes: { class: "mention" } }),
    TaskTag,
    DateMention,
    PageMention,
    Citation,
    Callout,
    CommentMark,
  ];
  const names = new Set(replace.map((e) => e.name));
  return [...base.filter((e) => !names.has(e.name)), ...replace];
}

let cached: Schema | undefined;

export function docSchema(): Schema {
  cached ??= getSchema(docExtensions());
  return cached;
}

export const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] } as const;
