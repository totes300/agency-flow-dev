import { Extension, InputRule, type Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { NodeSelection, Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state"
import type { Node as PMNode } from "@tiptap/pm/model"
import type { EditorView } from "@tiptap/pm/view"
import * as actions from "@/components/docs/editor/actions"
import * as blocks from "@/components/docs/editor/blocks"
import type { DocEditorSlots } from "@/components/docs/editor/slots"
import { typedChip, type ChipNode, type Person, type TypedOptions } from "@/components/docs/editor/typed-chips"

export type KeymapDeps = {
  slots: () => DocEditorSlots
  people: () => readonly Person[]
  /** Opens the ⋮⋮ menu of the line the caret is in. */
  openBlockMenu: () => void
  /** Opens the link field for the selection. */
  openLink: () => void
}

const atCaret = (editor: Editor, run: (unit: blocks.Unit) => boolean) => {
  const unit = actions.unitAtCaret(editor)
  return !!unit && run(unit)
}

const selectedNode = (state: EditorState) => (state.selection instanceof NodeSelection ? state.selection : null)

function selectNode(editor: Editor, pos: number): true {
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)).scrollIntoView())
  return true
}

/** The last line of what comes before a position, or the first of what comes after, when it must not be merged into. */
function solidNeighbour(doc: PMNode, edge: number, side: "before" | "after"): number | null {
  const $edge = doc.resolve(edge)
  let node = side === "before" ? $edge.nodeBefore : $edge.nodeAfter
  let pos = side === "before" ? edge - (node?.nodeSize ?? 0) : edge
  while (node) {
    if (blocks.isTaskLine(node) && (side === "after" || node.childCount === 1)) return pos
    if (node.type.name === "table" || (node.isBlock && node.isAtom)) return pos
    const inner: PMNode | null = side === "before" ? node.lastChild : node.firstChild
    if (!inner || !(blocks.isList(node) || (blocks.isItem(node) && side === "before" && blocks.isList(inner)))) return null
    pos = side === "before" ? pos + node.nodeSize - 1 - inner.nodeSize : pos + 1
    node = inner
  }
  return null
}

/** Removes a selected task line without the lines under it. */
function removeSelectedTask(editor: Editor): boolean {
  const selected = selectedNode(editor.state)
  if (!selected || !blocks.isTaskLine(selected.node)) return false
  const tr = closeHistory(editor.state.tr)
  blocks.removeTaskLine(tr, selected.from)
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

function backspace(editor: Editor): boolean {
  if (removeSelectedTask(editor)) return true
  const { selection, doc } = editor.state
  const { $from } = selection
  if (!selection.empty || $from.parentOffset > 0 || $from.depth === 0) return false
  if (/^table/.test($from.node(1).type.name)) return false

  const item = actions.itemAround(editor)
  if (item && $from.index($from.depth - 1) === 0 && $from.node($from.depth - 1) === item.node) {
    return actions.outdent(editor) || actions.turnUnitInto(editor, item.pos, "text")
  }
  const unit = blocks.unitAt(doc, selection.from)
  if (unit?.kind === "block" && $from.before() <= unit.pos + 1) {
    const now = blocks.kindOf(unit, doc)
    if (now !== null && now !== "text") return actions.turnUnitInto(editor, unit.pos, "text")
  }
  const solid = solidNeighbour(doc, $from.before(), "before")
  return solid !== null && selectNode(editor, solid)
}

function forwardDelete(editor: Editor): boolean {
  if (removeSelectedTask(editor)) return true
  const { selection, doc } = editor.state
  const { $from } = selection
  if (!selection.empty || $from.depth === 0 || $from.parentOffset < $from.parent.content.size) return false
  // Up from the end of the last line of nested lists to where something follows.
  let depth = $from.depth
  while (depth > 1 && $from.after(depth) === $from.end(depth - 1)) depth -= 1
  if (/^table/.test($from.node(depth - 1).type.name)) return false
  const solid = solidNeighbour(doc, $from.after(depth), "after")
  return solid !== null && selectNode(editor, solid)
}

function enter(editor: Editor): boolean {
  const { state } = editor
  const selected = selectedNode(state)
  if (selected && blocks.isTaskLine(selected.node)) {
    const tr = state.tr
    const at = blocks.insertBelow(tr, { kind: "item", pos: selected.from, node: selected.node })
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at)).scrollIntoView())
    return true
  }
  const item = actions.itemAround(editor)
  if (!state.selection.empty || !item || state.selection.$from.parent.content.size > 0 || item.node.childCount > 1) return false
  // An empty line steps out, and at the edge ends the list.
  return actions.outdent(editor) || actions.turnUnitInto(editor, item.pos, "text")
}

/** Below a table or callout that ends the page there is nowhere to go: make a line. */
function arrowDown(editor: Editor): boolean {
  const { $head, empty } = editor.state.selection
  const { doc } = editor.state
  if (!empty || $head.depth < 2 || $head.index(0) !== doc.childCount - 1 || !editor.view.endOfTextblock("down")) return false
  const block = $head.node(1)
  if (block.type.name === "table" ? $head.index(1) !== block.childCount - 1 : block.type.name !== "callout" || $head.index(1) !== block.childCount - 1) return false
  actions.writeAtEnd(editor)
  return true
}

/** A name or a date typed out after `@` turns into its chip at the space or the full stop after it. */
export function insertTypedChip(view: EditorView, from: number, to: number, text: string, people: readonly Person[], options?: TypedOptions & { onChip?: (chip: ChipNode) => void }): boolean {
  // A phone may put in a word with the space after it at once.
  if (from !== to || !/^[^\n]*[\s,.;:!?)]$/.test(text)) return false
  const $from = view.state.doc.resolve(from)
  if ($from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === "code")) return false
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼") + text
  const typed = typedChip(before, people, new Date(), options)
  // The comments of a task know no dates.
  const type = typed && view.state.schema.nodes[typed.chip.type]
  if (!typed || !type) return false
  // First what was typed, then the chip: Undo gives the words back.
  view.dispatch(view.state.tr.insertText(text, from))
  const tr = closeHistory(view.state.tr)
  const node = type.create(typed.chip.attrs)
  const end = from + text.length - 1
  tr.replaceWith(end - (typed.text.length - 1), end, node)
  view.dispatch(tr)
  options?.onChip?.(typed.chip)
  return true
}

/** Before sending: the name right before the caret counts too, without a space after it. */
export function finishTypedChip(view: EditorView, people: readonly Person[], options?: TypedOptions): void {
  const { from, to } = view.state.selection
  insertTypedChip(view, from, to, " ", people, { ...options, complete: true })
}

/** One step per task line and one per typed thing, but none of the package's own. */
const isRemote = (tr: Transaction) => tr.getMeta("rebased") !== undefined

export function docKeymap(deps: KeymapDeps) {
  return Extension.create({
    name: "docKeymap",
    priority: 1000,

    addKeyboardShortcuts() {
      const editor = this.editor as Editor as Parameters<typeof actions.indent>[0]
      const inList = () => actions.itemAround(editor) !== null
      const inTable = () => blocks.inTable(editor.state.doc, editor.state.selection.from)
      const onSelection = (run: () => void) => {
        if (editor.state.selection.empty) return false
        run()
        return true
      }
      return {
        "Mod-Shift-ArrowUp": () => atCaret(editor, (unit) => actions.moveUnit(editor, unit.pos, -1) || true),
        "Mod-Shift-ArrowDown": () => atCaret(editor, (unit) => actions.moveUnit(editor, unit.pos, 1) || true),
        // Always ours: the browser would bookmark the page.
        "Mod-d": () => atCaret(editor, (unit) => actions.duplicateUnit(editor, unit.pos) || true),
        "Mod-Enter": () => actions.toggleChecked(editor),
        "Mod-Shift-o": () => actions.createTaskFromSelection(editor, deps.slots()),
        "Mod-Shift-m": () => actions.commentOnSelection(editor, deps.slots()),
        "Mod-k": () => onSelection(deps.openLink),
        "Mod-/": () => {
          deps.openBlockMenu()
          return true
        },
        "Shift-F10": () => {
          deps.openBlockMenu()
          return true
        },
        // In a table Tab goes from cell to cell; in a list it never leaves the page.
        Tab: () => !inTable() && inList() && (actions.indent(editor) || true),
        "Shift-Tab": () => !inTable() && inList() && (actions.outdent(editor) || true),
        Enter: () => enter(editor),
        Backspace: () => backspace(editor),
        Delete: () => forwardDelete(editor),
        ArrowDown: () => arrowDown(editor),
      }
    },

    addInputRules() {
      const editor = this.editor as Parameters<typeof actions.indent>[0]
      return [
        // `[] ` on a line that is in a list already: the line changes, not a list in a list.
        new InputRule({
          find: /^\s*\[([ x]?)\]\s$/,
          handler: ({ state, range, match }) => {
            const { tr } = state
            const unit = blocks.unitAt(tr.doc, range.from)
            if (unit?.kind !== "item" || unit.node.type.name !== "listItem" || blocks.inTable(tr.doc, range.from)) return null
            tr.delete(range.from, range.to)
            blocks.turnInto(tr, unit.pos, "checkbox")
            if (match[1] === "x") {
              const now = blocks.unitAt(tr.doc, tr.selection.from)
              if (now?.kind === "item") tr.setNodeAttribute(now.pos, "checked", true)
            }
          },
        }),
        new InputRule({
          find: /^["“”]\s$/,
          handler: ({ state, range }) => {
            const { tr } = state
            const unit = blocks.unitAt(tr.doc, range.from)
            if (unit?.kind !== "block" || unit.node.type.name !== "paragraph") return null
            tr.delete(range.from, range.to)
            blocks.turnInto(tr, unit.pos, "callout")
          },
        }),
      ].map((rule) => {
        const { handler } = rule
        rule.handler = (props) => (editor.isEditable ? handler(props) : null)
        return rule
      })
    },

    addProseMirrorPlugins() {
      const { editor } = this
      return [
        new Plugin({
          // Someone else's words never turn into links here: their own editor does that.
          filterTransaction(tr) {
            if (isRemote(tr)) tr.setMeta("preventAutolink", true)
            return true
          },
          /** The words of a task line live in the task: its own empty line is never typed into. */
          appendTransaction(_transactions, _before, state) {
            const { selection } = state
            if (!(selection instanceof TextSelection) || !selection.empty) return null
            const { $from } = selection
            const line = $from.depth > 1 ? $from.node(-1) : null
            if (!blocks.isTaskLine(line) || $from.index(-1) !== 0) return null
            return state.tr.setSelection(NodeSelection.create(state.doc, $from.before(-1)))
          },
          props: {
            handleTextInput(view, from, to, text) {
              if (blocks.isTaskLine(selectedNode(view.state)?.node)) return true
              return insertTypedChip(view, from, to, text, deps.people())
            },
            handlePaste: (view) => blocks.isTaskLine(selectedNode(view.state)?.node),
            handleClick(view, _pos, event) {
              const threads: string[] = []
              for (let el = event.target as Element | null; el && el !== view.dom; el = el.parentElement) {
                const id = el.getAttribute("data-thread-id")
                if (id) threads.push(id)
              }
              if (threads.length > 0) deps.slots().onOpenThread?.(threads)
              return false
            },
            handleDOMEvents: {
              // The empty space under the text writes a new line at the end.
              mousedown(view, event) {
                const last = view.dom.lastElementChild
                if (event.target !== view.dom || !last || !editor.isEditable || event.clientY <= last.getBoundingClientRect().bottom) return false
                event.preventDefault()
                actions.writeAtEnd(editor as Parameters<typeof actions.indent>[0])
                return true
              },
            },
          },
        }),
      ]
    },
  })
}
