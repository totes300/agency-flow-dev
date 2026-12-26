import { Extension } from "@tiptap/core"
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model"
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state"
import { insertBlocks, inTable, isItem, isTaskLine, unitAt } from "@/components/docs/editor/blocks"
import { parseMarkdown } from "@/lib/docs/edit"
import { toast } from "sonner"

/** The server takes at most 700,000 characters in one change; markup needs some of it. */
const MAX_PASTE = 500_000

const MARKDOWN = /^ {0,3}(?:#{1,3} \S|[-*+] \S|\d{1,3}[.)] \S|> \S|```|\|.+\||(?:-{3,}|\*{3,})\s*$)|\*\*[^\s*][^*]*\*\*|\[[^\]\n]+\]\(https?:[^)\s]+\)/m

export const looksLikeMarkdown = (text: string) => MARKDOWN.test(text)

/**
 * A comment thread or a task belongs to one place. Cut and pasted it moves;
 * copied, the second one is only words.
 */
export function withoutTaken(slice: Slice, doc: PMNode): Slice {
  const taken = new Set<string>()
  doc.descendants((node) => {
    if (node.attrs.taskId) taken.add(`task:${String(node.attrs.taskId)}`)
    if (node.attrs.threadId) taken.add(`thread:${String(node.attrs.threadId)}`)
    for (const mark of node.marks) if (mark.type.name === "comment") taken.add(`thread:${String(mark.attrs.threadId)}`)
  })
  if (taken.size === 0) return slice
  let changed = false
  const clean = (fragment: Fragment): Fragment => {
    const nodes: PMNode[] = []
    fragment.forEach((node) => {
      let next = node
      const marks = node.marks.filter((mark) => mark.type.name !== "comment" || !taken.has(`thread:${String(mark.attrs.threadId)}`))
      if (marks.length < node.marks.length) next = next.mark(marks)
      if (node.type.name === "taskTag" && taken.has(`task:${String(node.attrs.taskId)}`)) {
        changed = true
        return
      }
      const attrs = { ...node.attrs }
      if (isTaskLine(node) && taken.has(`task:${String(node.attrs.taskId)}`)) attrs.taskId = null
      if (node.type.name === "image" && taken.has(`thread:${String(node.attrs.threadId)}`)) attrs.threadId = null
      const content = clean(node.content)
      if (!node.isText && (attrs.taskId !== node.attrs.taskId || attrs.threadId !== node.attrs.threadId || content !== node.content)) {
        next = node.type.create(attrs, content, next.marks)
      }
      if (next !== node) changed = true
      nodes.push(next)
    })
    return nodes.length === fragment.childCount && nodes.every((node, i) => node === fragment.child(i)) ? fragment : Fragment.from(nodes)
  }
  const content = clean(slice.content)
  return changed ? new Slice(content, Math.min(slice.openStart, Slice.maxOpen(content).openStart), Math.min(slice.openEnd, Slice.maxOpen(content).openEnd)) : slice
}

export function docPaste(imagePrefix: string) {
  return Extension.create({
    name: "docPaste",
    priority: 500,
    addProseMirrorPlugins() {
      let dragging = false
      return [
        new Plugin({
          props: {
            handleDOMEvents: {
              dragstart: () => {
                dragging = true
                return false
              },
              dragend: () => {
                dragging = false
                return false
              },
            },
            // Dragged text is still in the page here, but it moves.
            transformPasted: (slice, view) => (dragging ? slice : withoutTaken(slice, view.state.doc)),
            handlePaste(view, event, slice) {
              const text = event.clipboardData?.getData("text/plain") ?? ""
              if (Math.max(text.length, slice.content.size) > MAX_PASTE) {
                toast.error("That is too much text at once. Paste it in parts.")
                return true
              }
              const { selection, schema } = view.state
              const { $from } = selection
              const plain = !event.clipboardData?.getData("text/html") && !event.clipboardData?.files.length
              if (!plain || $from.parent.type.spec.code || inTable(view.state.doc, selection.from) || !looksLikeMarkdown(text)) return false

              const content = parseMarkdown(schema, text, { imageSrcPrefixes: [imagePrefix] })
              const tr = view.state.tr
              if (content.childCount === 1 && content.firstChild!.type.name === "paragraph") {
                tr.replaceSelection(Slice.maxOpen(content))
              } else {
                if (!selection.empty) tr.deleteSelection()
                const nodes: PMNode[] = []
                content.forEach((node) => nodes.push(node))
                const end = insertPasted(tr, nodes)
                tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), -1))
              }
              view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"))
              return true
            },
          },
        }),
      ]
    },
  })
}

/** Lines of the same kind continue the list the caret is in; the rest goes below the block. */
function insertPasted(tr: Transaction, nodes: PMNode[]): number {
  const caret = tr.selection.from
  const unit = unitAt(tr.doc, caret)
  const list = nodes.length === 1 ? nodes[0] : null
  if (unit?.kind === "item" && !isTaskLine(unit.node) && list && isItem(list.firstChild) && tr.doc.resolve(unit.pos).parent.type === list.type) {
    const end = unit.pos + unit.node.nodeSize
    const empty = unit.node.childCount === 1 && unit.node.firstChild!.childCount === 0
    if (empty) tr.replaceWith(unit.pos, end, list.content)
    else tr.insert(end, list.content)
    return (empty ? unit.pos : end) + list.content.size
  }
  const at = insertBlocks(tr, caret, nodes)
  return at + nodes.reduce((size, node) => size + node.nodeSize, 0)
}
