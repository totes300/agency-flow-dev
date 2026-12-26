/**
 * What `⋮⋮`, `/` and the shortcuts do to a page, as plain changes to a
 * transaction: no editor, no browser. A unit is what one handle stands for: a
 * list line with the lines under it, a table row, or any other block of the
 * page. The first row of a table stands for the whole table.
 *
 * Every change keeps the text it does not touch in place (it moves the wrapping
 * around it), so what someone else types in the same line meanwhile survives.
 */
import { Fragment, Slice, type Node as PMNode, type NodeType } from "@tiptap/pm/model"
import { ReplaceAroundStep, type Transform } from "@tiptap/pm/transform"

export type Unit = { kind: "block" | "item" | "row"; pos: number; node: PMNode }

export type LineKind = "text" | "heading" | "smallHeading" | "checkbox" | "bulletList" | "orderedList" | "callout"

/** The order of "Turn into" (mockup, scene 4). */
export const LINE_KINDS: readonly LineKind[] = ["text", "heading", "smallHeading", "checkbox", "bulletList", "orderedList", "callout"]

const LIST_OF: Partial<Record<LineKind, [list: string, item: string]>> = {
  checkbox: ["taskList", "taskItem"],
  bulletList: ["bulletList", "listItem"],
  orderedList: ["orderedList", "listItem"],
}

const isCell = (node: PMNode) => node.type.name === "tableCell" || node.type.name === "tableHeader"
export const isList = (node: PMNode | null | undefined) =>
  !!node && (node.type.name === "taskList" || node.type.name === "bulletList" || node.type.name === "orderedList")
export const isItem = (node: PMNode | null | undefined) => !!node && (node.type.name === "taskItem" || node.type.name === "listItem")
const isRow = (node: PMNode | null | undefined) => node?.type.name === "tableRow"
const isContainer = (node: PMNode | null | undefined) => node?.type.name === "callout" || node?.type.name === "blockquote"
/** A line that stands for a task: its words live in the task, not here. */
export const isTaskLine = (node: PMNode | null | undefined) => node?.type.name === "taskItem" && typeof node.attrs.taskId === "string"

export function unitAt(doc: PMNode, pos: number): Unit | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  const after = $pos.parent.isTextblock ? null : $pos.nodeAfter
  if (after && isItem(after)) return { kind: "item", pos: $pos.pos, node: after }
  if (after && isRow(after)) return rowOrTable(doc, $pos.pos)
  let item: Unit | null = null
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (isRow(node)) return rowOrTable(doc, $pos.before(depth))
    if (!item && isItem(node)) item = { kind: "item", pos: $pos.before(depth), node }
  }
  if (item) return item
  if ($pos.depth > 0) return { kind: "block", pos: $pos.before(1), node: $pos.node(1) }
  if (after) return isList(after) ? unitAt(doc, $pos.pos + 1) : { kind: "block", pos: $pos.pos, node: after }
  const before = $pos.nodeBefore
  if (!before) return null
  if (isList(before)) return { kind: "item", pos: $pos.pos - 1 - before.lastChild!.nodeSize, node: before.lastChild! }
  return { kind: "block", pos: $pos.pos - before.nodeSize, node: before }
}

function rowOrTable(doc: PMNode, rowPos: number): Unit {
  const $row = doc.resolve(rowPos)
  if ($row.index() > 0) return { kind: "row", pos: rowPos, node: $row.nodeAfter! }
  return { kind: "block", pos: $row.before(), node: $row.parent }
}

/** How a unit reads now, or null when it cannot become something else. */
export function kindOf(unit: Unit, doc: PMNode): LineKind | "code" | "quote" | null {
  if (unit.kind === "row" || isTaskLine(unit.node)) return null
  if (unit.kind === "item") {
    const list = doc.resolve(unit.pos).parent.type.name
    return list === "taskList" ? "checkbox" : (list as LineKind)
  }
  switch (unit.node.type.name) {
    case "paragraph":
      return "text"
    case "heading":
      return unit.node.attrs.level === 1 ? "heading" : "smallHeading"
    case "callout":
      return "callout"
    case "codeBlock":
      return "code"
    case "blockquote":
      return "quote"
    default:
      return null
  }
}

// ─── Turn into ───────────────────────────────────────────────────────────────

/** Swaps the shell of `[from, to)` for `shell`, leaving what is inside the gap untouched. */
function reshell(tr: Transform, from: number, to: number, gapFrom: number, gapTo: number, shell: PMNode | null, insert: number): void {
  tr.step(new ReplaceAroundStep(from, to, gapFrom, gapTo, shell ? new Slice(Fragment.from(shell), 0, 0) : Slice.empty, insert, true))
}

function joinLists(tr: Transform, listPos: number): number {
  const list = tr.doc.nodeAt(listPos)
  if (!list || !isList(list)) return listPos
  const end = listPos + list.nodeSize
  if (tr.doc.resolve(end).nodeAfter?.type === list.type) tr.join(end)
  const before = tr.doc.resolve(listPos).nodeBefore
  if (before?.type !== list.type) return listPos
  tr.join(listPos)
  return listPos - before.nodeSize
}

/** Leaves the item alone in its list. Returns where that list starts. */
function isolate(tr: Transform, itemPos: number): number {
  const $item = tr.doc.resolve(itemPos)
  const end = itemPos + $item.nodeAfter!.nodeSize
  if ($item.index() < $item.parent.childCount - 1) tr.split(end)
  if ($item.index() === 0) return itemPos - 1
  tr.split(itemPos)
  return itemPos + 1
}

function setLine(tr: Transform, pos: number, type: NodeType, level?: number): void {
  const node = tr.doc.nodeAt(pos)!
  tr.setBlockType(pos, pos + node.nodeSize, type, (old) => ({
    ...(typeof old.attrs.textAlign === "string" ? { textAlign: old.attrs.textAlign } : {}),
    ...(level ? { level } : {}),
  }))
}

/** Turns one paragraph, heading or code block into `to`. */
function turnTextblock(tr: Transform, pos: number, to: LineKind): void {
  const { nodes } = tr.doc.type.schema
  if (to === "text") return setLine(tr, pos, nodes.paragraph)
  if (to === "heading") return setLine(tr, pos, nodes.heading, 1)
  if (to === "smallHeading") return setLine(tr, pos, nodes.heading, 2)
  if (tr.doc.nodeAt(pos)!.type !== nodes.paragraph) setLine(tr, pos, nodes.paragraph)
  const end = pos + tr.doc.nodeAt(pos)!.nodeSize
  const names = LIST_OF[to]
  if (!names) return reshell(tr, pos, end, pos, end, nodes.callout.create(), 1)
  reshell(tr, pos, end, pos, end, nodes[names[0]].create(null, nodes[names[1]].create()), 2)
  joinLists(tr, pos)
}

/** Turns the unit that starts at `pos` into another kind of line. False when it cannot. */
export function turnInto(tr: Transform, pos: number, to: LineKind): boolean {
  const unit = tr.doc.nodeAt(pos) && unitAt(tr.doc, pos)
  if (!unit || unit.pos !== pos) return false
  const now = kindOf(unit, tr.doc)
  if (now === null) return false
  if (now === to && !(to === "smallHeading" && unit.node.attrs.level !== 2)) return true
  const { nodes } = tr.doc.type.schema

  if (unit.kind === "item") {
    const listPos = isolate(tr, pos)
    const listEnd = listPos + tr.doc.nodeAt(listPos)!.nodeSize
    const names = LIST_OF[to]
    if (names) {
      reshell(tr, listPos, listEnd, listPos + 2, listEnd - 2, nodes[names[0]].create(null, nodes[names[1]].create()), 2)
      joinLists(tr, listPos)
      return true
    }
    // The lines under it stay lists, below the new block.
    reshell(tr, listPos, listEnd, listPos + 2, listEnd - 2, null, 0)
    if (to !== "text") turnTextblock(tr, listPos, to)
    return true
  }

  if (isContainer(unit.node)) {
    if (to === "callout") {
      tr.setNodeMarkup(pos, nodes.callout)
      return true
    }
    const lines: number[] = []
    unit.node.forEach((child, offset) => {
      if (child.isTextblock) lines.push(pos + offset)
    })
    const end = pos + unit.node.nodeSize
    reshell(tr, pos, end, pos + 1, end - 1, null, 0)
    for (const line of lines.reverse()) turnTextblock(tr, line, to)
    return true
  }

  turnTextblock(tr, pos, to)
  return true
}

/** The lines a selection touches that can become something else. */
export function linesIn(doc: PMNode, from: number, to: number): number[] {
  const found: number[] = []
  doc.nodesBetween(from, to, (node, pos, parent) => {
    if (isItem(node)) {
      if (!isTaskLine(node) && from <= pos + 1 + node.firstChild!.nodeSize) found.push(pos)
      return true
    }
    if (isList(node)) return true
    if (parent === doc && (node.isTextblock || isContainer(node))) found.push(pos)
    return false
  })
  return found
}

export function turnLinesInto(tr: Transform, from: number, to: number, kind: LineKind): boolean {
  let any = false
  // From the bottom up, so the lines still to come keep their places.
  for (const pos of linesIn(tr.doc, from, to).reverse()) any = turnInto(tr, pos, kind) || any
  return any
}

/** In a table cell only the paragraph becomes a checkbox; the row stays a row. */
export function checkboxInCell(tr: Transform, pos: number): boolean {
  const $pos = tr.doc.resolve(pos)
  if ($pos.parent.type.name !== "paragraph" || !isCell($pos.node($pos.depth - 1))) return false
  turnTextblock(tr, $pos.before(), "checkbox")
  return true
}

// ─── Remove, duplicate, add ──────────────────────────────────────────────────

/** Removes a node with the lists it leaves empty. What must hold something keeps an empty line. */
export function removeNode(tr: Transform, pos: number): void {
  const $pos = tr.doc.resolve(pos)
  let from = pos
  let to = pos + $pos.nodeAfter!.nodeSize
  let depth = $pos.depth
  while (depth > 0 && isList($pos.node(depth)) && $pos.node(depth).childCount === 1) {
    from = $pos.before(depth)
    to = $pos.after(depth)
    depth -= 1
  }
  if ($pos.node(depth).childCount === 1) tr.replaceWith(from, to, tr.doc.type.schema.nodes.paragraph.create())
  else tr.delete(from, to)
}

/** Takes away one task line; the lines under it stay. */
export function removeTaskLine(tr: Transform, pos: number): void {
  const node = tr.doc.nodeAt(pos)!
  if (node.childCount === 1) return removeNode(tr, pos)
  const listPos = isolate(tr, pos)
  const listEnd = listPos + tr.doc.nodeAt(listPos)!.nodeSize
  reshell(tr, listPos, listEnd, listPos + 2, listEnd - 2, null, 0)
  tr.delete(listPos, listPos + tr.doc.nodeAt(listPos)!.nodeSize)
  joinLists(tr, listPos)
}

/** A copy has its own life: no comments, and no second line for the same task. */
function cleanCopy(node: PMNode): PMNode | null {
  if (node.isText) return node.mark(node.marks.filter((mark) => mark.type.name !== "comment"))
  if (node.type.name === "taskTag" || isTaskLine(node)) return null
  if (node.type.name === "image") return node.type.create({ ...node.attrs, threadId: null }, null, node.marks)
  if (node.isLeaf) return node
  const children: PMNode[] = []
  node.forEach((child) => {
    const copy = cleanCopy(child)
    if (copy) children.push(copy)
  })
  if (isList(node) && children.length === 0) return null
  const content = Fragment.from(children)
  if (node.type.validContent(content)) return node.copy(content)
  // Its task lines stayed behind and what is left is no such block (a callout or a cell needs a line): fill it up.
  return node.type.createAndFill(node.attrs, content, node.marks)
}

/** Puts a copy below. Returns where the copy starts, or null when the unit cannot be copied. */
export function duplicate(tr: Transform, unit: Unit): number | null {
  const copy = cleanCopy(unit.node)
  if (!copy) return null
  const at = unit.pos + unit.node.nodeSize
  tr.insert(at, copy)
  return at
}

/** `+`: an empty line right below. Returns where to put the caret. */
export function insertBelow(tr: Transform, unit: Unit): number {
  const { nodes } = tr.doc.type.schema
  const end = unit.pos + unit.node.nodeSize
  if (unit.kind === "row") {
    const cells: PMNode[] = []
    unit.node.forEach((cell) => cells.push(nodes.tableCell.createAndFill({ colspan: cell.attrs.colspan, colwidth: cell.attrs.colwidth })!))
    tr.insert(end, nodes.tableRow.create(null, cells))
    return end + 3
  }
  if (unit.kind === "item") {
    const under = unit.node.maybeChild(1)
    const inside = isList(under)
    const at = inside ? unit.pos + 2 + unit.node.firstChild!.nodeSize : end
    const type = inside ? under!.firstChild!.type : unit.node.type
    tr.insert(at, type.create(null, nodes.paragraph.create()))
    return at + 2
  }
  tr.insert(end, nodes.paragraph.create())
  return end + 1
}

/** Puts blocks after the block the caret is in; an empty line there is replaced. Returns where they start. */
export function insertBlocks(tr: Transform, caret: number, blocks: PMNode[]): number {
  const unit = unitAt(tr.doc, caret)
  const $caret = tr.doc.resolve(caret)
  if (!unit || $caret.depth === 0) {
    tr.insert(caret, blocks)
    return caret
  }
  const at = $caret.after(1)
  tr.insert(at, blocks)
  if (unit.kind === "row" || !isEmptyLine(unit.node)) return at
  const before = tr.doc.content.size
  removeNode(tr, unit.pos)
  return at - (before - tr.doc.content.size)
}

function isEmptyLine(node: PMNode): boolean {
  if (isTaskLine(node) || node.isAtom || node.textContent !== "") return false
  if (isItem(node)) return node.childCount === 1 && node.firstChild!.childCount === 0
  return node.isTextblock && node.childCount === 0
}

// ─── Move ────────────────────────────────────────────────────────────────────

/** ⌘⇧↑ and ⌘⇧↓: past the line above or below, within the same list or table. Returns the new place. */
export function moveBy(tr: Transform, unit: Unit, direction: -1 | 1): number | null {
  const $pos = tr.doc.resolve(unit.pos)
  const target = $pos.index() + direction
  if (target < (unit.kind === "row" ? 1 : 0) || target >= $pos.parent.childCount) return null
  const past = $pos.parent.child(target).nodeSize
  const at = unit.pos + direction * past
  tr.delete(unit.pos, unit.pos + unit.node.nodeSize)
  tr.insert(at, unit.node)
  return at
}

export type Drop = { pos: number; node: PMNode; after: boolean }

/** Where a dragged unit may land when the pointer is on `over`, or null. */
export function dropTarget(doc: PMNode, source: Unit, over: Unit, lowerHalf: boolean): Drop | null {
  let { pos, node } = over
  let after = lowerHalf
  if (source.kind === "row") {
    const table = doc.resolve(source.pos).before()
    if (over.kind === "block" && over.pos === table) {
      // Nothing goes above the header.
      pos = table + 1
      node = over.node.firstChild!
      after = true
    } else if (over.kind !== "row" || doc.resolve(over.pos).before() !== table) return null
  } else if (over.kind === "row" || (source.kind === "block" && over.kind === "item")) {
    const $over = doc.resolve(over.pos)
    pos = $over.before(1)
    node = $over.node(1)
  }
  const end = pos + node.nodeSize
  const sourceEnd = source.pos + source.node.nodeSize
  // Onto itself or something in it; or a block of the page onto its own place.
  if (pos >= source.pos && pos < sourceEnd) return null
  // Right where it already is.
  if (after ? end === source.pos : sourceEnd === pos) return null
  return { pos, node, after }
}

/** Moves a unit, with everything under it, to a drop target. Returns the new place. */
export function moveTo(tr: Transform, source: Unit, drop: Drop): number {
  const start = tr.steps.length
  const { nodes } = tr.doc.type.schema
  const at = drop.after ? drop.pos + drop.node.nodeSize : drop.pos
  let placed = at
  let listPos: number | null = null

  if (source.kind !== "item") {
    tr.insert(at, source.node)
  } else {
    const own = tr.doc.resolve(source.pos).parent.type
    if (!isItem(drop.node)) {
      tr.insert(at, own.create(null, source.node))
      listPos = at
      placed = at + 1
    } else if (drop.node.type === source.node.type) {
      tr.insert(at, source.node)
    } else if (!isTaskLine(source.node)) {
      tr.insert(at, drop.node.type.create(null, source.node.content))
    } else {
      // A task line stays one, so the other list opens up around it.
      const $at = tr.doc.resolve(at)
      const first = $at.index() === 0
      const last = $at.index() === $at.parent.childCount
      if (!first && !last) tr.split(at)
      const between = first ? at - 1 : at + 1
      tr.insert(between, nodes.taskList.create(null, source.node))
      placed = between + 1
    }
  }

  // The insertion can sit exactly where the source starts: the source is then after it.
  const inserted = tr.mapping.maps.length
  removeNode(tr, tr.mapping.slice(start).map(source.pos, 1))
  const moved = tr.mapping.slice(inserted)
  placed = moved.map(placed, -1)
  if (listPos === null) return placed
  listPos = moved.map(listPos, -1)
  return joinLists(tr, listPos) === listPos ? placed : placed - 2
}

// ─── Checkboxes ──────────────────────────────────────────────────────────────

const isOpenCheckbox = (node: PMNode) =>
  node.type.name === "taskItem" && !isTaskLine(node) && !node.attrs.checked && node.firstChild!.textContent.trim() !== ""

/** Open checkboxes under a line, for "Create task with 2 sub-tasks". */
export function openCheckboxesUnder(item: PMNode): number {
  let count = 0
  item.descendants((node) => {
    if (isOpenCheckbox(node)) count += 1
  })
  return count
}

/** The open checkboxes a selection covers. A few words within one line are just words. */
export function pickedCheckboxes(doc: PMNode, from: number, to: number): number[] {
  const found: number[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (isOpenCheckbox(node) && from <= pos + 1 + node.firstChild!.nodeSize) found.push(pos)
  })
  if (found.length !== 1) return found
  const line = doc.nodeAt(found[0])!.firstChild!.textContent.trim()
  return doc.textBetween(from, to, " ").trim().length < line.length * 0.8 ? [] : found
}

/** How many lists a position is inside of, up to its table cell: 1 for a line at the edge. */
export function listDepth(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos)
  let depth = 0
  for (let d = $pos.depth; d > 0 && !isCell($pos.node(d)); d -= 1) if (isList($pos.node(d))) depth += 1
  return depth
}

export function inTable(doc: PMNode, pos: number): boolean {
  const $pos = doc.resolve(pos)
  for (let d = $pos.depth; d > 0; d -= 1) if (isRow($pos.node(d))) return true
  return false
}
