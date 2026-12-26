import { Transform } from "@tiptap/pm/transform"
import type { Node as PMNode } from "@tiptap/pm/model"
import { describe, expect, it } from "vitest"
import * as blocks from "@/components/docs/editor/blocks"
import { docSchema } from "@/lib/docs/schema"

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }
const text = (value: string): Json => ({ type: "text", text: value })
const p = (value = ""): Json => ({ type: "paragraph", ...(value ? { content: [text(value)] } : {}) })
const h = (level: number, value: string): Json => ({ type: "heading", attrs: { level }, content: [text(value)] })
const li = (value: string, ...under: Json[]): Json => ({ type: "listItem", content: [p(value), ...under] })
const box = (value: string, ...under: Json[]): Json => ({ type: "taskItem", attrs: { checked: false }, content: [p(value), ...under] })
const task = (taskId: string, ...under: Json[]): Json => ({ type: "taskItem", attrs: { checked: false, taskId }, content: [p(), ...under] })
const ul = (...content: Json[]): Json => ({ type: "bulletList", content })
const ol = (...content: Json[]): Json => ({ type: "orderedList", content })
const tl = (...content: Json[]): Json => ({ type: "taskList", content })
const callout = (...content: Json[]): Json => ({ type: "callout", content })
const row = (type: string, ...cells: string[]): Json => ({ type: "tableRow", content: cells.map((c) => ({ type, content: [p(c)] })) })
const table = (...rows: string[][]): Json => ({ type: "table", content: rows.map((r, i) => row(i ? "tableCell" : "tableHeader", ...r)) })
const start = (...content: Json[]) => new Transform(docSchema().nodeFromJSON({ type: "doc", content }))

/** The page as short lines: "ul(li(a ul(li(b))))". */
function show(node: PMNode): string {
  const short: Record<string, string> = { paragraph: "p", bulletList: "ul", orderedList: "ol", taskList: "tl", listItem: "li", taskItem: "box", tableRow: "tr", tableCell: "td", tableHeader: "th" }
  if (node.isText) return node.text!
  const children: string[] = []
  node.forEach((child) => children.push(show(child)))
  if (node.type.name === "doc") return children.join(" ")
  const name = node.type.name === "heading" ? `h${node.attrs.level}` : node.attrs.taskId ? `task:${node.attrs.taskId}` : (short[node.type.name] ?? node.type.name)
  return `${name}(${children.join(" ")})`
}
/** The unit whose own line reads `value`. */
function unit(tr: Transform, value: string): blocks.Unit {
  let at = -1
  tr.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === value) at = pos
  })
  return blocks.unitAt(tr.doc, at)!
}
const done = (tr: Transform) => {
  tr.doc.check()
  return show(tr.doc)
}

describe("units", () => {
  it("is the inner list line, a table row, or the block of the page", () => {
    const tr = start(p("a"), ul(li("b", ul(li("c")))), callout(p("d")), table(["head", "x"], ["cell", "y"]))
    expect(unit(tr, "a").kind).toBe("block")
    expect(unit(tr, "c")).toMatchObject({ kind: "item" })
    expect(unit(tr, "c").node.textContent).toBe("c")
    expect(unit(tr, "d").node.type.name).toBe("callout")
    expect(unit(tr, "head").node.type.name).toBe("table")
    expect(unit(tr, "cell").kind).toBe("row")
  })
})

describe("turn into", () => {
  it.each([
    ["text", "p(a)"],
    ["heading", "h1(a)"],
    ["smallHeading", "h2(a)"],
    ["checkbox", "tl(box(p(a)))"],
    ["bulletList", "ul(li(p(a)))"],
    ["orderedList", "ol(li(p(a)))"],
    ["callout", "callout(p(a))"],
  ] as const)("a line becomes %s and back", (kind, result) => {
    const tr = start(p("a"))
    expect(blocks.turnInto(tr, 0, kind)).toBe(true)
    expect(done(tr)).toBe(result)
    blocks.turnInto(tr, unit(tr, "a").pos, "text")
    expect(done(tr)).toBe("p(a)")
  })

  it("takes one line out of the middle of a list", () => {
    const tr = start(ul(li("a"), li("b"), li("c")))
    blocks.turnInto(tr, unit(tr, "b").pos, "heading")
    expect(done(tr)).toBe("ul(li(p(a))) h1(b) ul(li(p(c)))")
  })

  it("keeps the lines under a line, and joins a neighbouring list", () => {
    const tr = start(tl(box("a")), ul(li("b", ul(li("c")))), tl(box("d")))
    blocks.turnInto(tr, unit(tr, "b").pos, "checkbox")
    expect(done(tr)).toBe("tl(box(p(a)) box(p(b) ul(li(p(c)))) box(p(d)))")
  })

  it("does not touch the text itself, so a line typed in meanwhile survives", () => {
    const tr = start(p("a"), p("bc"))
    const inside = 5
    blocks.turnInto(tr, 3, "checkbox")
    expect(tr.mapping.mapResult(inside).deleted).toBe(false)
    expect(tr.doc.textBetween(tr.mapping.map(inside), tr.mapping.map(inside) + 1)).toBe("c")
  })

  it("turns every line of a selection", () => {
    const tr = start(p("a"), h(1, "b"), ol(li("c"), li("d")))
    blocks.turnLinesInto(tr, 1, tr.doc.content.size, "checkbox")
    expect(done(tr)).toBe("tl(box(p(a)) box(p(b)) box(p(c)) box(p(d)))")
  })

  it("leaves tables and task lines alone", () => {
    const tr = start(table(["a"], ["b"]), tl(task("t1")))
    expect(blocks.turnInto(tr, 0, "text")).toBe(false)
    expect(blocks.turnInto(tr, tr.doc.firstChild!.nodeSize + 1, "text")).toBe(false)
    expect(tr.steps).toHaveLength(0)
  })

  it("puts a checkbox inside a table cell", () => {
    const tr = start(table(["a"], ["b"]))
    let at = 0
    tr.doc.descendants((n, pos) => {
      if (n.text === "b") at = pos
    })
    expect(blocks.checkboxInCell(tr, at)).toBe(true)
    expect(done(tr)).toBe("table(tr(th(p(a))) tr(td(tl(box(p(b))))))")
  })
})

describe("duplicate, remove, add", () => {
  it("duplicates a line with what is under it, without the comment and the task lines", () => {
    const commented: Json = { type: "paragraph", content: [{ type: "text", text: "a", marks: [{ type: "comment", attrs: { threadId: "x" } }] }] }
    const tr = start(ul({ type: "listItem", content: [commented, tl(task("t1"), box("b"))] }))
    blocks.duplicate(tr, unit(tr, "a"))
    expect(done(tr)).toBe("ul(li(p(a) tl(task:t1(p()) box(p(b)))) li(p(a) tl(box(p(b)))))")
    expect(tr.doc.firstChild!.child(1).firstChild!.firstChild!.marks).toHaveLength(0)
  })

  it("does not duplicate a task line", () => {
    const tr = start(tl(task("t1")))
    expect(blocks.duplicate(tr, blocks.unitAt(tr.doc, 1)!)).toBeNull()
  })

  it("duplicates a block that holds only task lines as an empty one, never as a broken page", () => {
    const tr = start(callout(tl(task("t1"))))
    expect(blocks.duplicate(tr, blocks.unitAt(tr.doc, 0)!)).not.toBeNull()
    expect(done(tr)).toBe("callout(tl(task:t1(p()))) callout(p())")
  })

  it("duplicates a table row whose cell holds only task lines with an empty cell", () => {
    const cells = (type: string, ...content: Json[]): Json => ({ type: "tableRow", content: content.map((c) => ({ type, content: [c] })) })
    const tr = start({ type: "table", content: [cells("tableHeader", p("head"), p("x")), cells("tableCell", p("cell"), tl(task("t1")))] })
    blocks.duplicate(tr, unit(tr, "cell"))
    expect(done(tr)).toBe("table(tr(th(p(head)) th(p(x))) tr(td(p(cell)) td(tl(task:t1(p())))) tr(td(p(cell)) td(p())))")
  })

  it("removes the list with its last line, and leaves an empty line on an empty page", () => {
    const tr = start(ul(li("a")))
    blocks.removeNode(tr, unit(tr, "a").pos)
    expect(done(tr)).toBe("p()")
  })

  it("keeps the lines under a removed task line", () => {
    const tr = start(tl(box("a"), task("t1", tl(box("b"))), box("c")))
    let at = 0
    tr.doc.descendants((n, pos) => {
      if (n.attrs.taskId === "t1") at = pos
    })
    blocks.removeTaskLine(tr, at)
    expect(done(tr)).toBe("tl(box(p(a)) box(p(b)) box(p(c)))")
  })

  it("adds an empty line below a block, a list line and a row", () => {
    const tr = start(p("a"), ul(li("b")), table(["h"], ["c"]))
    for (const value of ["a", "b", "c"]) {
      const caret = blocks.insertBelow(tr, unit(tr, value))
      expect(tr.doc.resolve(caret).parent.type.name).toBe("paragraph")
    }
    expect(done(tr)).toBe("p(a) p() ul(li(p(b)) li(p())) table(tr(th(p(h))) tr(td(p(c))) tr(td(p())))")
  })

  it("puts a new block in place of an empty line and after a written one", () => {
    const hr = () => docSchema().nodes.horizontalRule.create()
    const empty = start(p("a"), p(), p("b"))
    blocks.insertBlocks(empty, 4, [hr()])
    expect(done(empty)).toBe("p(a) horizontalRule() p(b)")
    const written = start(p("a"))
    blocks.insertBlocks(written, 1, [hr()])
    expect(done(written)).toBe("p(a) horizontalRule()")
  })
})

describe("move", () => {
  const drop = (tr: Transform, from: string, to: string, lower: boolean) => {
    const source = unit(tr, from)
    const target = blocks.dropTarget(tr.doc, source, unit(tr, to), lower)
    if (!target) return null
    const at = blocks.moveTo(tr, source, target)
    expect(tr.doc.nodeAt(at)!.textContent).toContain(from)
    return done(tr)
  }

  it("goes one up or down and stops at the ends", () => {
    const tr = start(p("a"), p("b"), p("c"))
    const at = blocks.moveBy(tr, unit(tr, "a"), 1)!
    expect(tr.doc.nodeAt(at)!.textContent).toBe("a")
    expect(done(tr)).toBe("p(b) p(a) p(c)")
    blocks.moveBy(tr, unit(tr, "c"), -1)
    expect(done(tr)).toBe("p(b) p(c) p(a)")
    expect(blocks.moveBy(tr, unit(tr, "a"), 1)).toBeNull()
  })

  it("keeps a row under the header", () => {
    const tr = start(table(["h"], ["a"], ["b"]))
    expect(blocks.moveBy(tr, unit(tr, "a"), -1)).toBeNull()
    expect(drop(tr, "b", "h", false)).toBe("table(tr(th(p(h))) tr(td(p(b))) tr(td(p(a))))")
  })

  it("moves blocks both ways", () => {
    expect(drop(start(p("a"), p("b"), p("c")), "a", "c", true)).toBe("p(b) p(c) p(a)")
    expect(drop(start(p("a"), p("b"), p("c")), "c", "a", false)).toBe("p(c) p(a) p(b)")
  })

  it("does nothing on its own place or inside itself", () => {
    expect(drop(start(p("a"), p("b")), "a", "b", false)).toBeNull()
    expect(drop(start(p("a"), p("b")), "a", "a", true)).toBeNull()
    expect(drop(start(ul(li("a", ul(li("b"))))), "a", "b", true)).toBeNull()
  })

  it("carries the lines under a line and takes the kind of the list it lands in", () => {
    expect(drop(start(ul(li("a", ul(li("b"))), li("c")), tl(box("d"))), "a", "d", true)).toBe("ul(li(p(c))) tl(box(p(d)) box(p(a) ul(li(p(b)))))")
  })

  it("moves a line out from under another, and leaves no empty list", () => {
    expect(drop(start(ul(li("a", ul(li("b"))), li("c"))), "b", "c", true)).toBe("ul(li(p(a)) li(p(c)) li(p(b)))")
    expect(drop(start(ul(li("a", ul(li("b"))))), "b", "a", false)).toBe("ul(li(p(b)) li(p(a)))")
  })

  it("stays a list line among text, and joins the list next to it", () => {
    expect(drop(start(ul(li("a"), li("b")), p("c")), "a", "c", true)).toBe("ul(li(p(b))) p(c) ul(li(p(a)))")
    expect(drop(start(ul(li("a")), p("c"), p("d"), ul(li("b"))), "b", "c", false)).toBe("ul(li(p(a)) li(p(b))) p(c) p(d)")
  })

  it("goes around a whole list with a block", () => {
    expect(drop(start(p("a"), ul(li("b"), li("c"))), "a", "b", true)).toBe("ul(li(p(b)) li(p(c))) p(a)")
  })

  it("never loses the task of a task line", () => {
    const tr = start(tl(task("t1")), ul(li("a"), li("b")))
    const source = blocks.unitAt(tr.doc, 1)!
    const at = blocks.moveTo(tr, source, blocks.dropTarget(tr.doc, source, unit(tr, "a"), true)!)
    expect(tr.doc.nodeAt(at)!.attrs.taskId).toBe("t1")
    expect(done(tr)).toBe("ul(li(p(a))) tl(task:t1(p())) ul(li(p(b)))")
  })
})

describe("checkboxes", () => {
  it("counts the open ones", () => {
    const ticked: Json = { type: "taskItem", attrs: { checked: true }, content: [p("done")] }
    const tr = start(tl(box("a", tl(box("b"), ticked, box("")))), p("c"))
    expect(blocks.openCheckboxesUnder(unit(tr, "a").node)).toBe(1)
    expect(blocks.pickedCheckboxes(tr.doc, 1, tr.doc.content.size)).toHaveLength(2)
  })

  it("a few words within one line are just words", () => {
    const tr = start(tl(box("Send the shoot plan")))
    expect(blocks.pickedCheckboxes(tr.doc, 3, 7)).toHaveLength(0)
    expect(blocks.pickedCheckboxes(tr.doc, 3, 22)).toHaveLength(1)
  })
})
