"use client"

/** How the page's own nodes look in the browser. Names and attributes stay as in lib/docs/schema.ts. */
import type { NodeViewRenderer } from "@tiptap/core"
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps, type ReactNodeViewProps } from "@tiptap/react"
import type { Node as PMNode } from "@tiptap/pm/model"
import { CircleDotIcon } from "lucide-react"
import { isTaskLine } from "@/components/docs/editor/blocks"
import { dateLabel, dateTitle } from "@/components/docs/editor/dates"
import { HALF_WIDTH } from "@/components/docs/editor/images"
import { useDocEditorSlots } from "@/components/docs/editor/slots"
import { Citation, DateMention, DocImage, DocTaskItem, PageMention, TaskTag } from "@/lib/docs/schema"

function TaskLineView({ node }: NodeViewProps) {
  const { renderTaskLine } = useDocEditorSlots()
  const taskId = String(node.attrs.taskId)
  return (
    <NodeViewWrapper as="div">
      <div contentEditable={false} data-task-line="" suppressContentEditableWarning>
        {renderTaskLine?.(taskId) ?? (
          <span className="flex items-center gap-2.5 text-muted-foreground">
            <CircleDotIcon className="size-4" aria-hidden />
            Task
          </span>
        )}
      </div>
      <NodeViewContent />
    </NodeViewWrapper>
  )
}

function TaskTagView({ node }: NodeViewProps) {
  const { renderTaskTag } = useDocEditorSlots()
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      {renderTaskTag?.(String(node.attrs.taskId)) ?? <span className="doc-tag">Task</span>}
    </NodeViewWrapper>
  )
}

function PageMentionView({ node }: NodeViewProps) {
  const { renderPage } = useDocEditorSlots()
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      {renderPage?.(String(node.attrs.docId)) ?? <span className="doc-tag">Page</span>}
    </NodeViewWrapper>
  )
}

function CitationView({ node }: NodeViewProps) {
  const { onCitation } = useDocEditorSlots()
  const line = Number(node.attrs.line)
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      {onCitation && Number.isInteger(line) ? (
        <button type="button" className="doc-citation focus-ring" aria-label={`Line ${line} of the transcript`} onClick={() => onCitation(line)}>
          {line}
        </button>
      ) : (
        <span className="doc-citation">{String(node.attrs.line ?? "")}</span>
      )}
    </NodeViewWrapper>
  )
}

/** A checkbox keeps the plain view; it becomes the task's line the moment it is one. */
const TaskItemView = DocTaskItem.extend({
  addNodeView() {
    const plain = this.parent?.()
    const task = ReactNodeViewRenderer(TaskLineView, {
      as: "li",
      attrs: { "data-type": "taskItem", "data-task": "" },
      update: ({ newNode, updateProps }) => {
        if (!isTaskLine(newNode)) return false
        updateProps()
        return true
      },
    })
    const render: NodeViewRenderer = (props) => {
      if (isTaskLine(props.node) || !plain) return task(props)
      const view = plain(props)
      const update = view.update?.bind(view)
      view.update = (node: PMNode, ...rest) => !isTaskLine(node) && (update?.(node, ...rest) ?? true)
      return view
    }
    return render
  },
}).configure({
  nested: true,
  a11y: { checkboxLabel: (node) => node.firstChild?.textContent || "Empty checkbox" },
})

const DateView = DateMention.extend({
  renderHTML({ node, HTMLAttributes }) {
    const date = String(node.attrs.date ?? "")
    const known = /^\d{4}-\d{2}-\d{2}$/.test(date)
    return [
      "span",
      { ...HTMLAttributes, "data-type": "date-mention", class: "mention", ...(known ? { title: dateTitle(date) } : {}) },
      `@${known ? dateLabel(date, new Date()) : date}`,
    ]
  },
  renderText: ({ node }) => `@${dateLabel(String(node.attrs.date ?? ""), new Date())}`,
})

/** The task editor's image, which also follows a size set by someone else. */
const ImageView = DocImage.configure({
  resize: { enabled: true, directions: ["left", "right"], minWidth: 80, minHeight: 40, alwaysPreserveAspectRatio: true },
}).extend({
  addNodeView() {
    const make = this.parent?.()
    if (!make) return null
    return (props) => {
      const view = make(props)
      const dom = view.dom as HTMLElement
      const img = dom.querySelector("img")
      const show = (node: PMNode) => {
        const { width } = node.attrs as { width: number | null }
        dom.toggleAttribute("data-half", !!width && Number(width) <= HALF_WIDTH)
        if (!img) return
        img.style.width = width ? `${width}px` : ""
        // The width alone keeps the shape where the column is narrower than the image.
        img.style.height = ""
        if (node.attrs.threadId) img.setAttribute("data-thread-id", String(node.attrs.threadId))
        else img.removeAttribute("data-thread-id")
      }
      show(props.node)
      // It waits hidden for its size: a broken one has to show too, or nobody can remove it.
      img?.addEventListener("error", () => {
        dom.style.visibility = ""
        dom.style.pointerEvents = ""
      })
      const update = view.update?.bind(view)
      view.update = (node, ...rest) => {
        if (node.attrs.src !== props.node.attrs.src || !(update?.(node, ...rest) ?? true)) return false
        show(node)
        return true
      }
      return view
    }
  },
})

const inlineView = (component: React.ComponentType<ReactNodeViewProps>) => () => ReactNodeViewRenderer(component, { as: "span" })

export const nodeViews = [
  TaskItemView,
  DateView,
  ImageView,
  TaskTag.extend({ addNodeView: inlineView(TaskTagView) }),
  PageMention.extend({ addNodeView: inlineView(PageMentionView) }),
  Citation.extend({ addNodeView: inlineView(CitationView) }),
]
