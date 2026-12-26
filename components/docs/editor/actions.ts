/** What the menus, the handles and the shortcuts do, on a live editor. Each is one step for Undo. */
import type { Editor } from "@tiptap/react"
import { closeHistory } from "@tiptap/pm/history"
import type { Node as PMNode } from "@tiptap/pm/model"
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state"
import { addColumn, addRow, isInTable, removeColumn, selectedRect, TableMap, type TableRect } from "@tiptap/pm/tables"
import * as blocks from "@/components/docs/editor/blocks"
import type { DocEditorSlots } from "@/components/docs/editor/slots"
import { toast } from "sonner"

function change(editor: Editor, make: (tr: Transaction) => boolean | void, focus = true): boolean {
  if (!editor.isEditable) return false
  const tr = closeHistory(editor.state.tr)
  if (make(tr) === false) return false
  if (tr.docChanged || tr.selectionSet) editor.view.dispatch(tr.scrollIntoView())
  if (focus) editor.view.focus()
  return true
}

const caretAt = (tr: Transaction, pos: number) => tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), 1))

export function unitAtCaret(editor: Editor): blocks.Unit | null {
  const { selection, doc } = editor.state
  return blocks.unitAt(doc, selection instanceof NodeSelection ? selection.from : selection.head)
}

/** The unit itself, or the whole block when a table or list is what is meant. */
const unitFrom = (editor: Editor, pos: number) => blocks.unitAt(editor.state.doc, pos)

export function turnUnitInto(editor: Editor, pos: number, kind: blocks.LineKind): boolean {
  return change(editor, (tr) => blocks.turnInto(tr, pos, kind))
}

/** Every line the selection touches. */
export function turnSelectionInto(editor: Editor, kind: blocks.LineKind): boolean {
  const { from, to } = editor.state.selection
  if (blocks.inTable(editor.state.doc, from)) return kind === "checkbox" && change(editor, (tr) => blocks.checkboxInCell(tr, from))
  return change(editor, (tr) => blocks.turnLinesInto(tr, from, to, kind))
}

export function duplicateUnit(editor: Editor, pos: number): boolean {
  const unit = unitFrom(editor, pos)
  if (!unit) return false
  return change(editor, (tr) => {
    const at = blocks.duplicate(tr, unit)
    if (at === null) return false
    caretAt(tr, at + 1)
  })
}

export function deleteUnit(editor: Editor, pos: number): boolean {
  const unit = unitFrom(editor, pos)
  if (!unit) return false
  const isTask = blocks.isTaskLine(unit.node)
  const done = change(editor, (tr) => {
    if (isTask) blocks.removeTaskLine(tr, unit.pos)
    else blocks.removeNode(tr, unit.pos)
    caretAt(tr, unit.pos)
  })
  if (!done) return false
  const id = toast(unit.kind === "row" ? "Row deleted" : "Deleted", {
    action: { label: "Undo", onClick: () => editor.chain().focus().undo().run() },
  })
  // Undo takes back the last thing: after another edit that is no longer this.
  const onUpdate = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.getMeta("rebased") !== undefined) return
    toast.dismiss(id)
    editor.off("update", onUpdate)
  }
  editor.on("update", onUpdate)
  return true
}

export function moveUnit(editor: Editor, pos: number, direction: -1 | 1): boolean {
  const unit = unitFrom(editor, pos)
  if (!unit) return false
  const { selection } = editor.state
  const caret = selection.head - unit.pos
  return change(editor, (tr) => {
    const at = blocks.moveBy(tr, unit, direction)
    if (at === null) return false
    if (selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, at))
    else if (caret >= 0 && caret <= unit.node.nodeSize) caretAt(tr, at + caret)
  })
}

export function dropUnit(editor: Editor, source: blocks.Unit, target: blocks.Drop): boolean {
  return change(editor, (tr) => {
    caretAt(tr, blocks.moveTo(tr, source, target) + 1)
  })
}

/** `+`: a new line below; for a block it also types "/", so the menu opens. */
export function addBelow(editor: Editor, pos: number): boolean {
  const unit = unitFrom(editor, pos)
  if (!unit) return false
  const done = change(editor, (tr) => {
    // The caret is read from the page as it is after the insert.
    const at = blocks.insertBelow(tr, unit)
    tr.setSelection(TextSelection.create(tr.doc, at))
  })
  if (done && unit.kind === "block") editor.view.dispatch(editor.state.tr.insertText("/"))
  return done
}

// ─── Blocks from the "/" menu ────────────────────────────────────────────────

export function insertDivider(editor: Editor): boolean {
  const { nodes } = editor.schema
  return change(editor, (tr) => {
    const at = blocks.insertBlocks(tr, tr.selection.from, [nodes.horizontalRule.create()])
    if (tr.doc.resolve(at + 1).nodeAfter?.type !== nodes.paragraph) tr.insert(at + 1, nodes.paragraph.create())
    caretAt(tr, at + 1)
  })
}

export function insertTable(editor: Editor): boolean {
  const { schema } = editor
  const { nodes } = schema
  const cell = (type: "tableHeader" | "tableCell", words?: string) => nodes[type].create(null, nodes.paragraph.create(null, words ? schema.text(words) : null))
  const row = (type: "tableHeader" | "tableCell", ...words: string[]) => nodes.tableRow.create(null, [cell(type, words[0]), cell(type, words[1])])
  return change(editor, (tr) => {
    const table = nodes.table.create(null, [row("tableHeader", "Item", "Detail"), row("tableCell"), row("tableCell")])
    const at = blocks.insertBlocks(tr, tr.selection.from, [table])
    const end = at + table.nodeSize
    if (end === tr.doc.content.size) tr.insert(end, nodes.paragraph.create())
    // The first header is selected, so typing names it: table, row, cell, paragraph.
    tr.setSelection(TextSelection.create(tr.doc, at + 4, at + 4 + "Item".length))
  })
}

// ─── Lines ───────────────────────────────────────────────────────────────────

/** More would be too narrow to read, and the server refuses very deep pages. */
const MAX_LIST_DEPTH = 10

export function indent(editor: Editor): boolean {
  const { doc, selection } = editor.state
  if (blocks.listDepth(doc, selection.from) >= MAX_LIST_DEPTH) return false
  const item = itemAround(editor)
  return !!item && editor.commands.sinkListItem(item.node.type.name)
}

/** One level out; at the edge the line stays a list line. */
export function outdent(editor: Editor): boolean {
  const { doc, selection } = editor.state
  const item = itemAround(editor)
  if (!item || blocks.listDepth(doc, selection.from) < 2) return false
  const $item = doc.resolve(item.pos)
  const outer = $item.node($item.depth - 1)
  if (!blocks.isItem(outer)) return false
  if (outer.type === item.node.type) return editor.commands.liftListItem(item.node.type.name)
  // Under a line of another kind it takes that kind.
  const caret = selection.head - item.pos
  return change(editor, (tr) => {
    caretAt(tr, blocks.moveTo(tr, item, { pos: $item.before($item.depth - 1), node: outer, after: true }) + caret)
  })
}

/** The list line the caret is in, or the task line that is selected. */
export function itemAround(editor: Editor): blocks.Unit | null {
  const { selection } = editor.state
  const { $from } = selection
  if (selection instanceof NodeSelection && blocks.isItem(selection.node)) return { kind: "item", pos: selection.from, node: selection.node }
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (blocks.isItem(node)) return { kind: "item", pos: $from.before(depth), node }
  }
  return null
}

/** Ticks or unticks the checkbox the caret is in. */
export function toggleChecked(editor: Editor): boolean {
  const item = itemAround(editor)
  if (!item || item.node.type.name !== "taskItem" || blocks.isTaskLine(item.node)) return false
  return change(editor, (tr) => {
    tr.setNodeAttribute(item.pos, "checked", !item.node.attrs.checked)
  })
}

/** Puts the caret in an empty last line, adding one when the page ends in something else. */
export function writeAtEnd(editor: Editor): void {
  const last = editor.state.doc.lastChild
  if (last?.type.name === "paragraph" && last.childCount === 0) {
    editor.commands.focus("end")
    return
  }
  change(editor, (tr) => {
    tr.insert(tr.doc.content.size, editor.schema.nodes.paragraph.create())
    caretAt(tr, tr.doc.content.size - 1)
  })
}

// ─── Tables ──────────────────────────────────────────────────────────────────

function tableRect(tr: Transaction, tablePos: number): TableRect | null {
  const table = tr.doc.nodeAt(tablePos)
  if (table?.type.name !== "table") return null
  const map = TableMap.get(table)
  return { map, table, tableStart: tablePos + 1, left: 0, top: 0, right: map.width, bottom: map.height }
}

export function addTableRow(editor: Editor, tablePos: number): boolean {
  return change(editor, (tr) => {
    const rect = tableRect(tr, tablePos)
    if (!rect) return false
    addRow(tr, rect, rect.map.height)
    const added = tr.doc.nodeAt(tablePos)!
    caretAt(tr, tablePos + added.nodeSize - 1 - added.lastChild!.nodeSize + 1)
  })
}

/** Adds a column before column `at` (the count of columns: at the end). */
export function addTableColumn(editor: Editor, tablePos: number, at: number): boolean {
  return change(editor, (tr) => {
    const rect = tableRect(tr, tablePos)
    if (!rect) return false
    addColumn(tr, rect, at)
    const table = tr.doc.nodeAt(tablePos)!
    caretAt(tr, tablePos + 1 + TableMap.get(table).map[at] + 1)
  })
}

export function deleteTableColumn(editor: Editor, tablePos: number, column: number): boolean {
  return change(editor, (tr) => {
    const rect = tableRect(tr, tablePos)
    if (!rect) return false
    if (rect.map.width === 1) blocks.removeNode(tr, tablePos)
    else removeColumn(tr, rect, column)
    caretAt(tr, tablePos + 1)
  })
}

/** The table and the column the caret is in. */
export function columnAtCaret(editor: Editor): { tablePos: number; column: number } | null {
  if (!isInTable(editor.state)) return null
  const rect = selectedRect(editor.state)
  return { tablePos: rect.tableStart - 1, column: rect.left }
}

// ─── What the slots do ───────────────────────────────────────────────────────

export function createTaskFrom(editor: Editor, slots: DocEditorSlots, unit: blocks.Unit): boolean {
  if (!slots.createTask || !editor.isEditable || blocks.isTaskLine(unit.node)) return false
  slots.createTask(editor, unit.kind === "row" ? { type: "row", pos: unit.pos } : { type: "lines", positions: [unit.pos] })
  return true
}

/** Several checkboxes become several tasks, a few words stay text with a tag, a caret means its line. */
export function createTaskFromSelection(editor: Editor, slots: DocEditorSlots): boolean {
  if (!slots.createTask || !editor.isEditable) return false
  const { from, to, empty } = editor.state.selection
  if (empty || editor.state.selection instanceof NodeSelection) {
    const unit = unitAtCaret(editor)
    return !!unit && createTaskFrom(editor, slots, unit)
  }
  const positions = blocks.pickedCheckboxes(editor.state.doc, from, to)
  slots.createTask(editor, positions.length > 0 ? { type: "lines", positions } : { type: "text", from, to })
  return true
}

export function commentOnUnit(editor: Editor, slots: DocEditorSlots, unit: blocks.Unit): boolean {
  if (!slots.onComment) return false
  if (unit.node.type.name === "image") {
    slots.onComment(editor, { type: "image", pos: unit.pos })
    return true
  }
  const range = firstWords(unit)
  if (!range) return false
  slots.onComment(editor, { type: "text", ...range })
  return true
}

/** The words of a unit's own first line that has any: what a comment on it is about. */
export function firstWords(unit: blocks.Unit): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null
  const look = (node: PMNode, pos: number) => {
    if (found) return false
    if (node.isTextblock && node.textContent.trim() !== "") found = { from: pos + 1, to: pos + 1 + node.content.size }
    return !found
  }
  if (look(unit.node, unit.pos)) unit.node.descendants((node, pos) => look(node, unit.pos + 1 + pos))
  return found
}

export function commentOnSelection(editor: Editor, slots: DocEditorSlots): boolean {
  if (!slots.onComment) return false
  const { selection } = editor.state
  if (selection.empty || selection instanceof NodeSelection) {
    const unit = unitAtCaret(editor)
    return !!unit && commentOnUnit(editor, slots, unit)
  }
  slots.onComment(editor, { type: "text", from: selection.from, to: selection.to })
  return true
}
