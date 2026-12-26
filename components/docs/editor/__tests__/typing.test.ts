import { Editor } from "@tiptap/core"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import { Slice } from "@tiptap/pm/model"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as actions from "@/components/docs/editor/actions"
import { editorExtensions } from "@/components/docs/editor/extensions"
import { mentionItems } from "@/components/docs/editor/mention-items"
import { looksLikeMarkdown, withoutTaken } from "@/components/docs/editor/paste"
import { runSlashItem, slashItems } from "@/components/docs/editor/slash-items"
import type { DocEditorSlots } from "@/components/docs/editor/slots"
import { typedChip } from "@/components/docs/editor/typed-chips"
import { hrefFrom } from "@/components/docs/editor/toolbar"
import { EMPTY_DOC } from "@/lib/docs/schema"
import { tiptapToMarkdown } from "@/lib/mcp/tiptap-markdown"

let editor: Editor
let slots: DocEditorSlots
const openLink = vi.fn()
const openBlockMenu = vi.fn()

function start(content: unknown = EMPTY_DOC) {
  editor?.destroy()
  const element = document.body.appendChild(document.createElement("div"))
  editor = new Editor({
    element,
    content: content as never,
    extensions: editorExtensions({
      placeholder: "Write",
      imagePrefix: "https://x.convex.site",
      slots: () => slots,
      people: () => [{ _id: "u1", name: "Nóra Kiss" }],
      openBlockMenu,
      openLink,
      more: [],
    }),
  })
}
const md = () => tiptapToMarkdown(editor.getJSON())
const kinds = () => {
  const found: string[] = []
  editor.state.doc.forEach((node) => found.push(node.type.name))
  return found
}
function type(text: string) {
  for (const char of text) {
    const { from, to } = editor.state.selection
    const insert = () => editor.state.tr.insertText(char, from, to)
    if (!editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, char, insert))) editor.view.dispatch(insert())
  }
}
function press(key: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, ...modifiers })
  return !!editor.view.someProp("handleKeyDown", (f) => f(editor.view, event))
}
const caret = (text: string, end = false) => {
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) editor.commands.setTextSelection(end ? pos + text.length : pos)
  })
}
const task = { type: "taskItem", attrs: { checked: false, taskId: "t1" }, content: [{ type: "paragraph" }] }
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] })
const doc = (...content: unknown[]) => ({ type: "doc", content })

beforeEach(() => {
  // jsdom draws nothing, so it has no places to give.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  slots = {}
  start()
})
afterEach(() => {
  editor.destroy()
  document.body.innerHTML = ""
  vi.clearAllMocks()
})

describe("shorthand", () => {
  it.each([
    ["# ", "heading"],
    ["## ", "heading"],
    ["- ", "bulletList"],
    ["1. ", "orderedList"],
    ["[] ", "taskList"],
    ["[ ] ", "taskList"],
    ['" ', "callout"],
    ["> ", "blockquote"],
    ["``` ", "codeBlock"],
  ])("%s", (typed, kind) => {
    type(`${typed}a`)
    expect(kinds()).toEqual([kind])
    expect(editor.state.doc.textContent).toBe("a")
  })

  it("--- is a divider with a line to go on below", () => {
    type("---")
    type("a")
    expect(kinds()).toEqual(["horizontalRule", "paragraph"])
  })

  it("[] on a list line changes that line, in place", () => {
    type("- one")
    press("Enter")
    type("[] two")
    expect(kinds()).toEqual(["bulletList", "taskList"])
    expect(md()).toContain("- [ ] two")
  })

  it("words in the middle of a line stay", () => {
    type('say "yes" - or # no')
    expect(kinds()).toEqual(["paragraph"])
  })
})

describe("chips", () => {
  it("a written name and date turn into chips, and Undo gives the words back", () => {
    type("Ask @nora by @today ")
    const types: string[] = []
    editor.state.doc.descendants((node) => void (node.isInline && types.push(node.type.name)))
    expect(types).toEqual(["text", "mention", "text", "dateMention", "text"])
    editor.commands.undo()
    expect(editor.state.doc.textContent).toContain("@today ")
  })
  it("an agent goes by its whole name, and a longer name only waits for a space", () => {
    const bots = ["Grok Bot", "Grok Bot (test)"].map((name) => ({ _id: name, name, isAgent: true }))
    const id = (text: string, people = bots, options = {}) => (typedChip(text, people, new Date(), options)?.chip as { attrs: { id: string } } | undefined)?.attrs.id
    expect(id("@Grok ", [bots[0]])).toBeUndefined()
    expect(id("@Grok Bot ", [bots[0]])).toBe("Grok Bot")
    expect(id("@Grok Bot ")).toBeUndefined()
    expect(id("@Grok Bot,")).toBe("Grok Bot")
    expect(id("@Grok Bot ", bots, { complete: true })).toBe("Grok Bot")
    const nora = [{ _id: "n", name: "Nora Kiss", isAgent: false }]
    expect(id("@nora ", nora)).toBe("n")
    expect(id("@nora ", nora, { fullNames: true })).toBeUndefined()
  })
  it("Enter picks the agent named exactly, not a person whose name goes on", () => {
    const both = [{ _id: "p", name: "Claude Martin" }, { _id: "a", name: "Claude", isAgent: true }]
    expect(mentionItems("claude", both, [], new Date())[0].label).toBe("Claude")
    expect(mentionItems("cla", both, [], new Date())[0].label).toBe("Claude Martin")
  })
  it("not in code", () => {
    type("``` @nora ")
    expect(editor.state.doc.textContent).toBe("@nora ")
  })
  it("the menu: people, dates, pages, three of each until something is typed", () => {
    const people = [{ _id: "u1", name: "Nóra Kiss" }, { _id: "u2", name: "Adam Toth" }]
    const pages = Array.from({ length: 8 }, (_, i) => ({ _id: `d${i}`, title: `Plan ${i}`, where: "Company" }))
    const today = new Date(2026, 11, 25)
    const all = mentionItems("", people, pages, today)
    expect(all.map((i) => i.group)).toEqual(["People", "People", "Date", "Date", "Date", "Pages", "Pages", "Pages"])
    expect(mentionItems("nor", people, [], today).map((i) => i.label)).toEqual(["Nóra Kiss"])
    expect(mentionItems("kiss", people, [], today)).toHaveLength(1)
    const withAgent = mentionItems("", [{ _id: "bot", name: "Grok Bot", isAgent: true }, ...people], pages, today)
    expect(withAgent.slice(0, 4).map((i) => i.group)).toEqual(["People", "People", "Agents", "Date"])
    expect(mentionItems("grok", [{ _id: "bot", name: "Grok Bot", isAgent: true }, ...people], [], today)[0].chip).toEqual({ type: "mention", attrs: { id: "bot", label: "Grok Bot" } })
    const twoBots = ["Grok Bot (test)", "Grok Bot"].map((name) => ({ _id: name, name, isAgent: true }))
    expect(mentionItems("grok bot", twoBots, [], today).map((i) => i.label)).toEqual(["Grok Bot", "Grok Bot (test)"])
    expect(all.at(-1)!.chip).toEqual({ type: "pageMention", attrs: { docId: "d2" } })
  })
})

describe("the / menu", () => {
  const labels = (query: string, where = { inTable: false, canCreateTask: true }) => slashItems(query, where).map((item) => item.label)
  it("has the plan's commands in the plan's order", () => {
    expect(labels("")).toEqual(["Checkbox", "Task", "Text", "Heading", "Small heading", "Bullet list", "Numbered list", "Table", "Image", "Two images", "Callout", "Divider"])
  })
  it("filters by the name", () => {
    expect(labels("head")).toEqual(["Heading", "Small heading"])
    expect(labels("small h")).toEqual(["Small heading"])
    expect(labels("xyz")).toEqual([])
  })
  it("offers Task only when tasks can be made, and little in a table", () => {
    expect(labels("task", { inTable: false, canCreateTask: false })).toEqual([])
    expect(labels("", { inTable: true, canCreateTask: true })).toEqual(["Checkbox", "Task"])
  })
  it("runs each one in place of what was typed", () => {
    const run = (label: string) => {
      start(doc(p("a"), p("/x")))
      const range = { from: 4, to: 6 }
      editor.commands.setTextSelection(6)
      runSlashItem(editor, range, slashItems(label, { inTable: false, canCreateTask: true })[0], { slots, pickImages: vi.fn() })
      return kinds()
    }
    expect(run("Checkbox")).toEqual(["paragraph", "taskList"])
    expect(run("Callout")).toEqual(["paragraph", "callout"])
    expect(run("Divider")).toEqual(["paragraph", "horizontalRule", "paragraph"])
    expect(run("Table")).toEqual(["paragraph", "table", "paragraph"])
    const { from, to } = editor.state.selection
    expect(editor.state.doc.textBetween(from, to)).toBe("Item")
  })
})

describe("keys", () => {
  it("Tab and Shift+Tab make a sub-item and back, and never leave a list", () => {
    type("[] one")
    press("Enter")
    type("two")
    expect(press("Tab")).toBe(true)
    expect(md()).toBe("- [ ] one\n  - [ ] two")
    expect(press("Tab")).toBe(true)
    expect(press("Tab", { shiftKey: true })).toBe(true)
    expect(md()).toBe("- [ ] one\n- [ ] two")
    expect(press("Tab", { shiftKey: true })).toBe(true)
    expect(md()).toBe("- [ ] one\n- [ ] two")
  })

  it("Tab leaves the page from plain text", () => {
    type("one")
    expect(press("Tab")).toBe(false)
  })

  it("Enter on an empty sub-item steps out, then ends the list", () => {
    type("- one")
    press("Enter")
    press("Tab")
    press("Enter")
    expect(actions.itemAround(editor)!.pos).toBeGreaterThan(1)
    expect(editor.state.doc.firstChild!.childCount).toBe(2)
    press("Enter")
    expect(kinds()).toEqual(["bulletList", "paragraph"])
  })

  it("Backspace at the start of a line makes it plain text first", () => {
    for (const typed of ["# a", "[] a", "- a", '" a']) {
      start()
      type(typed)
      editor.commands.setTextSelection(editor.state.selection.$from.start())
      press("Backspace")
      expect(kinds()).toEqual(["paragraph"])
      expect(editor.state.doc.textContent).toBe("a")
    }
  })

  it("Mod+Enter ticks", () => {
    type("[] a")
    press("Enter", { ctrlKey: true })
    expect(md()).toBe("- [x] a")
  })

  it("moves, duplicates and deletes", () => {
    start(doc(p("a"), p("b")))
    caret("a")
    press("ArrowDown", { ctrlKey: true, shiftKey: true })
    expect(md()).toBe("b\n\na")
    press("d", { ctrlKey: true })
    expect(md()).toBe("b\n\na\n\na")
    actions.deleteUnit(editor, 0)
    expect(md()).toBe("a\n\na")
    editor.commands.undo()
    expect(md()).toBe("b\n\na\n\na")
  })

  it("+ adds an empty line below and opens the menu with a slash", () => {
    start(doc(p("a"), p("b")))
    expect(actions.addBelow(editor, 0)).toBe(true)
    const lines: string[] = []
    editor.state.doc.forEach((node) => lines.push(node.textContent))
    expect(lines).toEqual(["a", "/", "b"])
    expect(editor.state.selection.$head.parent.textContent).toBe("/")
  })

  it("opens the line menu and the link field", () => {
    type("word")
    press("/", { ctrlKey: true })
    expect(openBlockMenu).toHaveBeenCalled()
    press("k", { ctrlKey: true })
    expect(openLink).not.toHaveBeenCalled()
    editor.commands.setTextSelection({ from: 1, to: 5 })
    press("k", { ctrlKey: true })
    expect(openLink).toHaveBeenCalled()
  })

  it("Create task and Comment go to the slots, when there are any", () => {
    type("[] a")
    press("O", { ctrlKey: true, shiftKey: true, keyCode: 79 } as never)
    slots = { createTask: vi.fn(), onComment: vi.fn() }
    actions.createTaskFromSelection(editor, slots)
    expect(slots.createTask).toHaveBeenCalledWith(editor, { type: "lines", positions: [1] })
    editor.commands.setTextSelection({ from: 3, to: 4 })
    actions.commentOnSelection(editor, slots)
    expect(slots.onComment).toHaveBeenCalledWith(editor, { type: "text", from: 3, to: 4 })
  })
})

describe("a task line", () => {
  beforeEach(() => start(doc(p("a"), { type: "taskList", content: [task] }, p("b"))))
  const taskCount = () => {
    let count = 0
    editor.state.doc.descendants((node) => void (node.attrs.taskId && (count += 1)))
    return count
  }

  it("is selected as a whole and not typed into", () => {
    editor.commands.setTextSelection(6)
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    type("x")
    expect(editor.state.doc.textContent).toBe("ab")
    press("Enter")
    type("next")
    expect(md()).toContain("- [ ] next")
    expect(taskCount()).toBe(1)
  })

  it("Backspace and Delete beside it select it first, and remove it second", () => {
    caret("b")
    press("Backspace")
    expect(taskCount()).toBe(1)
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    press("Backspace")
    expect(taskCount()).toBe(0)
    editor.commands.undo()
    caret("a", true)
    press("Delete")
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    expect(taskCount()).toBe(1)
  })
})

describe("tables", () => {
  const size = () => {
    const table = editor.state.doc.firstChild!
    return [table.childCount, table.firstChild!.childCount]
  }
  it("adds and removes rows and columns", () => {
    actions.insertTable(editor)
    expect(size()).toEqual([3, 2])
    actions.addTableRow(editor, 0)
    actions.addTableColumn(editor, 0, 0)
    expect(size()).toEqual([4, 3])
    expect(editor.state.doc.firstChild!.firstChild!.child(1).textContent).toBe("Item")
    actions.deleteTableColumn(editor, 0, 0)
    expect(size()).toEqual([4, 2])
    expect(editor.state.doc.firstChild!.firstChild!.firstChild!.type.name).toBe("tableHeader")
  })
  it("Tab in the last cell adds a row", () => {
    actions.insertTable(editor)
    for (let i = 0; i < 6; i += 1) press("Tab")
    expect(size()).toEqual([4, 2])
  })
})

describe("paste", () => {
  const paste = (text: string) => {
    const event = { clipboardData: { getData: (kind: string) => (kind === "text/plain" ? text : ""), files: [], types: ["text/plain"] }, preventDefault: () => {} } as unknown as ClipboardEvent
    return editor.view.someProp("handlePaste", (f) => f(editor.view, event, Slice.empty, false))
  }
  it("Markdown keeps its headings, lists and checkboxes", () => {
    expect(paste("# Plan\n\n- [ ] one\n- [x] two\n\n1. a")).toBe(true)
    expect(kinds()).toEqual(["heading", "taskList", "orderedList"])
  })
  it("continues the list it is pasted into", () => {
    type("- one")
    press("Enter")
    paste("- two\n- three")
    expect(md()).toBe("- one\n- two\n- three")
  })
  it("knows plain text from Markdown", () => {
    expect(looksLikeMarkdown("Just a line. And 2 - 1 = 1")).toBe(false)
    expect(looksLikeMarkdown("see **this**")).toBe(true)
    expect(looksLikeMarkdown("- a")).toBe(true)
  })
  it("refuses more than the server would take", () => {
    expect(paste("a".repeat(500_001))).toBe(true)
    expect(editor.state.doc.textContent).toBe("")
  })
  it("a copied task line or comment does not come twice", () => {
    start(doc({ type: "taskList", content: [task] }, { type: "paragraph", content: [{ type: "text", text: "c", marks: [{ type: "comment", attrs: { threadId: "x" } }] }] }))
    const slice = editor.state.doc.slice(0, editor.state.doc.content.size)
    const copy = JSON.stringify(withoutTaken(slice, editor.state.doc).toJSON())
    expect(copy).not.toContain("t1")
    expect(copy).not.toContain("threadId\":\"x")
    editor.commands.clearContent()
    expect(withoutTaken(slice, editor.state.doc)).toBe(slice)
  })
})

it("takes web and mail addresses, never a script", () => {
  expect(hrefFrom("example.com/a")).toBe("https://example.com/a")
  expect(hrefFrom(" https://a.b ")).toBe("https://a.b")
  expect(hrefFrom("me@example.com")).toBe("mailto:me@example.com")
  expect(hrefFrom("javascript:alert(1)")).toBeNull()
  expect(hrefFrom("two words")).toBeNull()
})

it("a selection over text is still a text selection", () => {
  start(doc(p("ab")))
  editor.commands.setTextSelection({ from: 1, to: 3 })
  expect(editor.state.selection).toBeInstanceOf(TextSelection)
})
