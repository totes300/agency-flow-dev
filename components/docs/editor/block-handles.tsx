"use client"

import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref, type RefObject } from "react"
import type { Editor } from "@tiptap/react"
import type { Transaction } from "@tiptap/pm/state"
import { GripVerticalIcon, PlusIcon } from "lucide-react"
import * as actions from "@/components/docs/editor/actions"
import { BlockMenuItems } from "@/components/docs/editor/block-menu"
import * as blocks from "@/components/docs/editor/blocks"
import { domAt, firstLineMiddle, scrollerOf, unitAtY, usePointerOver } from "@/components/docs/editor/geometry"
import { keyLabel } from "@/components/docs/editor/keys"
import { useDocEditorSlots } from "@/components/docs/editor/slots"
import { CommentNavIcon } from "@/components/icons/nav-icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export type BlockHandlesApi = { openAtCaret: () => void }

/** From the text to the left edge of `+`; bullets and numbers hang outside the text. */
const HANDLE_REACH = 47
const MARKER_WIDTH = 22
const HANDLE_HEIGHT = 24
const DRAG_FROM_PX = 5
const SCROLL_EDGE_PX = 48
const SCROLL_STEP_PX = 10

type Place = { pos: number; left: number; top: number }
type Dragging = { line: { left: number; top: number; width: number } | null; shade: DOMRect | null }

const HANDLE = "grid h-6 place-items-center rounded-md text-muted-foreground focus-ring transition-colors hover:bg-muted hover:text-foreground"

/** `+` and `⋮⋮` beside the line under the mouse: add, a menu, drag to move. */
export function BlockHandles({ editor, area, ref }: { editor: Editor; area: RefObject<HTMLElement | null>; ref: Ref<BlockHandlesApi> }) {
  const slots = useDocEditorSlots()
  const [place, setPlace] = useState<Place | null>(null)
  const [menu, setMenu] = useState<{ byKeyboard: boolean } | null>(null)
  const [drag, setDrag] = useState<Dragging | null>(null)
  const busy = useRef(false)
  const dragged = useRef(false)
  const handedOver = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)

  const placeOf = (unit: blocks.Unit, always: boolean): Place | null => {
    const wrap = area.current
    const dom = domAt(editor.view, unit.pos)
    if (!wrap || !dom) return null
    const box = wrap.getBoundingClientRect()
    const rect = dom.getBoundingClientRect()
    const marker = unit.node.type.name === "listItem" ? MARKER_WIDTH : 0
    const left = rect.left - HANDLE_REACH - marker
    const edge = scrollerOf(wrap).getBoundingClientRect().left
    if (left < edge && !always) return null
    return { pos: unit.pos, left: Math.max(left, edge) - box.left, top: firstLineMiddle(editor.view, unit, dom) - HANDLE_HEIGHT / 2 - box.top }
  }

  usePointerOver(area, (point) => {
    if (busy.current || editor.isDestroyed) return
    const unit = point && editor.isEditable ? unitAtY(editor.view, point.y) : null
    const next = unit && placeOf(unit, false)
    setPlace((was) => (was && next && was.pos === next.pos && was.left === next.left && was.top === next.top ? was : next))
  })

  // The line keeps its handle while others type; typing here puts it away.
  useEffect(() => {
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return
      setPlace((was) => {
        if (!was || !busy.current) return null
        return { ...was, pos: transaction.mapping.map(was.pos, 1) }
      })
    }
    editor.on("transaction", onTransaction)
    return () => {
      editor.off("transaction", onTransaction)
      stopDrag.current?.()
    }
  }, [editor])

  const setMenuOpen = (next: { byKeyboard: boolean } | null) => {
    busy.current = next !== null
    setMenu(next)
    if (!next) setPlace(null)
  }

  useImperativeHandle(ref, () => ({
    openAtCaret() {
      const unit = editor.isEditable ? actions.unitAtCaret(editor) : null
      const next = unit && placeOf(unit, true)
      if (!next) return
      handedOver.current = false
      setPlace(next)
      busy.current = true
      setMenu({ byKeyboard: true })
    },
  }))

  const startDrag = (event: ReactPointerEvent) => {
    // Radix would open the menu on press; here a press may become a drag.
    event.preventDefault()
    dragged.current = false
    if (event.button !== 0 || !place || !area.current) return
    const start = { x: event.clientX, y: event.clientY }
    const point = { ...start }
    const scroller = scrollerOf(area.current)
    let source = place.pos
    let target: blocks.Drop | null = null
    let frame = 0

    const look = () => {
      const { view } = editor
      const from = view.state.doc.nodeAt(source) ? blocks.unitAt(view.state.doc, source) : null
      let over = unitAtY(view, point.y)
      target = null
      if (!from || !over) return setDrag({ line: null, shade: null })
      const rect = domAt(view, over.pos)?.getBoundingClientRect()
      let lower = !!rect && point.y > (over.kind === "item" ? firstLineMiddle(view, over, domAt(view, over.pos)!) : (rect.top + rect.bottom) / 2)
      // Under a line that has lines of its own: before the first of them.
      const under = over.node.maybeChild(1)
      if (lower && from.kind === "item" && over.kind === "item" && blocks.isList(under)) {
        over = { kind: "item", pos: over.pos + 1 + over.node.firstChild!.nodeSize + 1, node: under!.firstChild! }
        lower = false
      }
      target = blocks.dropTarget(view.state.doc, from, over, lower)
      const box = target && domAt(view, target.pos)?.getBoundingClientRect()
      setDrag({
        line: target && box ? { left: box.left, width: box.width, top: target.after ? box.bottom + 1 : box.top - 4 } : null,
        shade: domAt(view, from.pos)?.getBoundingClientRect() ?? null,
      })
    }
    const tick = () => {
      const edge = scroller.getBoundingClientRect()
      if (point.y < edge.top + SCROLL_EDGE_PX) scroller.scrollBy(0, -SCROLL_STEP_PX)
      else if (point.y > Math.min(edge.bottom, window.innerHeight) - SCROLL_EDGE_PX) scroller.scrollBy(0, SCROLL_STEP_PX)
      look()
      frame = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      point.x = e.clientX
      point.y = e.clientY
      if (dragged.current || Math.hypot(point.x - start.x, point.y - start.y) < DRAG_FROM_PX) return
      dragged.current = true
      busy.current = true
      frame = requestAnimationFrame(tick)
    }
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      source = transaction.mapping.map(source, 1)
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("keydown", key, true)
      editor.off("transaction", onTransaction)
      stopDrag.current = null
      busy.current = false
      setDrag(null)
    }
    const up = () => {
      if (dragged.current) look()
      const drop = target
      const from = blocks.unitAt(editor.state.doc, source)
      stop()
      if (dragged.current && drop && from) actions.dropUnit(editor, from, drop)
      if (dragged.current) setPlace(null)
    }
    const cancel = () => stop()
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !dragged.current) return
      e.preventDefault()
      e.stopPropagation()
      stop()
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("keydown", key, true)
    editor.on("transaction", onTransaction)
    stopDrag.current = stop
  }

  const unit = place && editor.state.doc.nodeAt(place.pos) ? blocks.unitAt(editor.state.doc, place.pos) : null
  if (!place || !unit) return null
  const canComment = !!slots.onComment && (unit.node.type.name === "image" || actions.firstWords(unit) !== null)
  return (
    <>
      {canComment && !drag ? (
        <button
          type="button"
          className={`${HANDLE} absolute left-full w-6 print:hidden`}
          style={{ top: place.top }}
          aria-label="Comment"
          title={`Comment ${keyLabel("Mod-Shift-M")}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setPlace(null)
            actions.commentOnUnit(editor, slots, unit)
          }}
        >
          <CommentNavIcon size={14} />
        </button>
      ) : null}
      <div className="absolute z-20 flex w-10 print:hidden" style={{ left: place.left, top: place.top }}>
        {unit.kind === "row" ? (
          <span className="w-6 shrink-0" />
        ) : (
          <button
            type="button"
            className={`${HANDLE} w-6 shrink-0`}
            aria-label="Add below"
            title="Add below"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const { pos } = place
              setPlace(null)
              actions.addBelow(editor, pos)
            }}
          >
            <PlusIcon className="size-4" aria-hidden />
          </button>
        )}
        <DropdownMenu open={menu !== null} onOpenChange={(open) => setMenuOpen(open ? { byKeyboard: false } : null)}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={`${HANDLE} w-5 shrink-0 cursor-grab touch-none`}
              aria-label="Line menu, drag to move"
              title={`Drag to move, click for the menu (${keyLabel("Mod-/")})`}
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={startDrag}
              onClick={() => {
                if (dragged.current) return
                handedOver.current = false
                setMenuOpen({ byKeyboard: false })
              }}
            >
              <GripVerticalIcon className="size-4" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-auto min-w-56"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              if (!handedOver.current) editor.view.focus()
            }}
          >
            <BlockMenuItems editor={editor} unit={unit} byKeyboard={menu?.byKeyboard ?? false} onSlot={() => (handedOver.current = true)} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {drag?.shade ? (
        <div
          aria-hidden
          className="pointer-events-none fixed z-10 bg-background opacity-60"
          style={{ left: drag.shade.left, top: drag.shade.top, width: drag.shade.width, height: drag.shade.height }}
        />
      ) : null}
      {drag?.line ? <div aria-hidden data-drop-line="" className="doc-drop-line pointer-events-none fixed z-30" style={drag.line} /> : null}
    </>
  )
}
