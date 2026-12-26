import { useEffect, useRef, type RefObject } from "react"
import type { EditorView } from "@tiptap/pm/view"
import { isItem, isList, unitAt, type Unit } from "@/components/docs/editor/blocks"

export const domAt = (view: EditorView, pos: number): HTMLElement | null => {
  const dom = view.nodeDOM(pos)
  return dom instanceof HTMLElement ? dom : null
}

/** The unit whose lines are at this height. Between two blocks it is the lower one, below the last the last. */
export function unitAtY(view: EditorView, y: number): Unit | null {
  const { doc } = view.state
  const child = (parentPos: number, count: number, size: (i: number) => number, from = 0): number | null => {
    let pos = parentPos
    let last: number | null = null
    for (let i = 0; i < count; i += 1) {
      if (i >= from) {
        const rect = domAt(view, pos)?.getBoundingClientRect()
        if (rect) {
          last = pos
          if (y <= rect.bottom) return pos
        }
      }
      pos += size(i)
    }
    return last
  }
  let pos = child(0, doc.childCount, (i) => doc.child(i).nodeSize)
  while (pos !== null) {
    const at: number = pos
    const node = doc.nodeAt(at)!
    if (isList(node)) {
      pos = child(at + 1, node.childCount, (i) => node.child(i).nodeSize)
      continue
    }
    if (isItem(node)) {
      const inner = child(at + 1, node.childCount, (i) => node.child(i).nodeSize)
      const under = inner !== null && isList(doc.nodeAt(inner)) ? domAt(view, inner)?.getBoundingClientRect() : null
      if (inner !== null && under && y >= under.top) {
        pos = inner
        continue
      }
      return { kind: "item", pos: at, node }
    }
    if (node.type.name === "table") {
      const row = child(at + 1, node.childCount, (i) => node.child(i).nodeSize)
      return row === null ? unitAt(doc, at) : unitAt(doc, row)
    }
    return { kind: "block", pos: at, node }
  }
  return null
}

/** The middle of the first line of a unit, where its handle sits. */
export function firstLineMiddle(view: EditorView, unit: Unit, dom: HTMLElement): number {
  const rect = dom.getBoundingClientRect()
  if (unit.node.isAtom) return Math.min(rect.top + 12, (rect.top + rect.bottom) / 2)
  let text = unit.pos
  view.state.doc.nodesBetween(unit.pos, unit.pos + unit.node.nodeSize, (node, pos) => {
    if (text === unit.pos && node.isTextblock) text = pos + 1
    return text === unit.pos
  })
  if (text === unit.pos) return rect.top + 12
  const line = view.coordsAtPos(text)
  // The hidden line of a task has no place of its own.
  return line.top < rect.top - 2 || line.top > rect.bottom ? rect.top + 12 : (line.top + line.bottom) / 2
}

export function scrollerOf(el: HTMLElement): HTMLElement {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return document.documentElement
}

/** How far left of the text the handles reach. */
export const GUTTER = 72

/** Follows the mouse over the text and its left margin; `null` when it is elsewhere. */
export function usePointerOver(area: RefObject<HTMLElement | null>, onMove: (point: { x: number; y: number } | null) => void) {
  const latest = useRef(onMove)
  useEffect(() => {
    latest.current = onMove
  })
  useEffect(() => {
    let frame = 0
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return
      const { clientX: x, clientY: y, target } = event
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const el = area.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        // On the text, or on the plain margin around it: not on a menu above either.
        const near = target instanceof Node && (el.contains(target) || target.contains(el))
        const inside = near && x >= rect.left - GUTTER && x <= rect.right + 24 && y >= rect.top - 24 && y <= rect.bottom + 24
        latest.current(inside ? { x, y } : null)
      })
    }
    window.addEventListener("pointermove", move)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", move)
    }
  }, [area])
}
