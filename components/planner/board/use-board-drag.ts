"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { useLatest } from "@/lib/hooks/use-latest"
import { columnCount, dayAt, indexSpan, type TimeAxis } from "./axis"
import { edgeSpeed, isHeadingFor, type ScrollEdges } from "./edge-scroll"
import type { Aim, Drag, Held } from "./gestures"
import { CARDS_TOP } from "./measures"
import { dropOrder, stack, type DropOrder } from "./packing"
import type { OwnedPiece } from "./plan"

/** A press that moves less than this is a click. */
const DRAG_THRESHOLD = 4

type Point = { x: number; y: number; takeOff: boolean }

type Press = {
  held: Held
  start: Point
  last: Point
  /** How far below the top of the card it was taken. */
  grabY: number
  onClick: () => void
  isDragging: boolean
}

export type BoardDrag = {
  drag: Drag | null
  /** Hands a press over. A press without a move ends in `onClick`. */
  begin: (
    event: { button: number; clientX: number; clientY: number; altKey: boolean; ctrlKey: boolean; pointerId: number },
    held: Held,
    options: { grabY?: number; onClick: () => void },
  ) => void
  /** Follows the pointer: the name of what is held while it is off the board. */
  flyRef: (element: HTMLElement | null) => void
}

const NO_DROP: DropOrder = { order: null, pushed: [] }

/** The cursor belongs to the gesture, whatever is under it (planner-board.css). */
function cursorOf({ held, aim }: Drag): string {
  if (held.kind === "draw") return "draw"
  if (held.kind === "move") return aim.takeOff && !aim.overPanel ? "take-off" : "move"
  return held.kind === "task" || held.kind === "timeOffMove" ? "move" : "pull"
}

/**
 * The one pointer engine of the page: cards, their edges, time off, drawing on
 * empty days, and tasks from the side panel. It re-renders only when the
 * snapped place changes, not on every pointer move.
 */
export function useBoardDrag({
  boardRef,
  panelRef,
  axis,
  columnWidth,
  railWidth,
  piecesOf,
  canEdit,
  onDrop,
}: {
  boardRef: RefObject<HTMLElement | null>
  /** The side panel: dropping a piece on it unplans. */
  panelRef: RefObject<HTMLElement | null>
  axis: TimeAxis
  columnWidth: number
  railWidth: number
  /** The cards on a person's row, as shown. */
  piecesOf: (userId: string) => readonly OwnedPiece[]
  canEdit: (userId: string) => boolean
  onDrop: (drag: Drag) => void
}): BoardDrag {
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const pressRef = useRef<Press | null>(null)
  const flyElement = useRef<HTMLElement | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const latest = useLatest({ axis, columnWidth, railWidth, piecesOf, canEdit, onDrop })

  const placeFly = useCallback(() => {
    const point = pressRef.current?.last
    const element = flyElement.current
    if (!point || !element) return
    const left = Math.min(window.innerWidth - element.offsetWidth - 8, point.x - 24)
    element.style.transform = `translate(${left}px, ${point.y - 14}px)`
  }, [])
  const flyRef = useCallback(
    (element: HTMLElement | null) => {
      flyElement.current = element
      placeFly()
    },
    [placeFly],
  )

  const begin = useCallback<BoardDrag["begin"]>(
    (event, held, { grabY = 0, onClick }) => {
      // Ctrl and a click is the right button on a Mac.
      if (event.button !== 0 || event.ctrlKey || pressRef.current) return
      const start: Point = { x: event.clientX, y: event.clientY, takeOff: event.altKey }
      const press: Press = { held, start, last: start, grabY, onClick, isDragging: false }
      pressRef.current = press
      let frame = 0

      const update = (next: Drag | null) => {
        dragRef.current = next
        setDrag(next)
        const root = document.documentElement
        if (next) root.dataset.plannerDrag = cursorOf(next)
        else delete root.dataset.plannerDrag
      }

      const step = () => {
        const board = boardRef.current
        if (!board) return
        placeFly()
        // A docked task stands in the place of the side panel, and takes a piece off the plan just the same.
        const panels = [panelRef.current, document.querySelector<HTMLElement>("[data-task-panel]")]
        const aim = aimAt(board, panels, press, latest.current)
        if (JSON.stringify(aim) !== JSON.stringify(dragRef.current?.aim)) update({ held, aim })
      }

      const edges = scroller()
      const tick = (now: number) => {
        const board = boardRef.current
        if (board && edges.scroll(board, press, latest.current.railWidth, now)) step()
        frame = requestAnimationFrame(tick)
      }

      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== event.pointerId) return
        // The button came up where the page could not see it.
        if (move.buttons === 0) return stop()
        press.last = { x: move.clientX, y: move.clientY, takeOff: move.altKey }
        if (!press.isDragging) {
          if (Math.hypot(move.clientX - start.x, move.clientY - start.y) < DRAG_THRESHOLD) return
          press.isDragging = true
          frame = requestAnimationFrame(tick)
        }
        step()
      }
      const stop = () => {
        cancelAnimationFrame(frame)
        document.removeEventListener("pointermove", onMove)
        document.removeEventListener("pointerup", onUp)
        document.removeEventListener("pointercancel", stop)
        window.removeEventListener("keydown", onKey, true)
        window.removeEventListener("keyup", onKey, true)
        pressRef.current = null
        stopRef.current = () => {}
        if (dragRef.current) update(null)
      }
      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== event.pointerId) return
        const dropped = dragRef.current
        stop()
        if (dropped) latest.current.onDrop(dropped)
        else if (!press.isDragging) press.onClick()
      }
      // While something is held the keyboard belongs to it: ⌥ takes a piece off, Esc lets go.
      const onKey = (key: KeyboardEvent) => {
        if (!press.isDragging) return
        key.stopPropagation()
        if (key.key === "Escape") {
          key.preventDefault()
          stop()
        } else if (key.key === "Alt") {
          key.preventDefault()
          press.last = { ...press.last, takeOff: key.type === "keydown" }
          step()
        }
      }
      document.addEventListener("pointermove", onMove)
      document.addEventListener("pointerup", onUp)
      document.addEventListener("pointercancel", stop)
      window.addEventListener("keydown", onKey, true)
      window.addEventListener("keyup", onKey, true)
      stopRef.current = stop
    },
    [boardRef, latest, panelRef, placeFly],
  )

  useEffect(() => () => stopRef.current(), [])

  return useMemo(() => ({ drag, begin, flyRef }), [drag, begin, flyRef])
}

/** Which day, whose row and where between the cards the pointer is. */
function aimAt(
  board: HTMLElement,
  panels: readonly (HTMLElement | null)[],
  { held, last, grabY }: Press,
  {
    axis,
    columnWidth,
    railWidth,
    piecesOf,
    canEdit,
  }: {
    axis: TimeAxis
    columnWidth: number
    railWidth: number
    piecesOf: (userId: string) => readonly OwnedPiece[]
    canEdit: (userId: string) => boolean
  },
): Aim {
  const box = board.getBoundingClientRect()
  // Beside the board the nearest day in view counts, never one that is scrolled away.
  const x = Math.max(box.left + railWidth, Math.min(box.right - 1, last.x))
  const pointed = Math.floor((x - box.left - railWidth + board.scrollLeft) / columnWidth)
  const column = Math.max(0, Math.min(columnCount(axis) - 1, pointed))
  const aim: Aim = { day: dayAt(axis, column), userId: null, drop: NO_DROP, takeOff: false, overPanel: false }

  const isOverPanel = panels.some((panel) => panel !== null && contains(panel.getBoundingClientRect(), last))

  if (held.kind === "move") {
    if (isOverPanel) return { ...aim, day: axis.start, overPanel: true }
    const row = nearestRow(board, last.y, canEdit)
    if (!row) return aim
    const own = indexSpan(axis, held.piece)
    const length = last.takeOff ? 0 : own.to - own.from
    const from = Math.max(0, last.takeOff ? column : column - held.grabbedColumn)
    const others = stack(axis, piecesOf(row.userId).filter((piece) => piece._id !== held.piece._id))
    const drop = dropOrder(others, { from, to: from + length }, row.y - grabY + 10, held.piece.laneOrder)
    return { ...aim, userId: row.userId, drop, takeOff: last.takeOff }
  }

  if (held.kind === "task") {
    const days = { left: box.left + railWidth, right: box.right, top: box.top, bottom: box.bottom }
    // On a narrow screen the panel lies over the days.
    const row = contains(days, last) && !isOverPanel ? nearestRow(board, last.y, canEdit) : null
    if (!row) return { ...aim, day: axis.start }
    const drop = dropOrder(stack(axis, piecesOf(row.userId)), { from: column, to: column }, row.y - 8, null)
    return { ...aim, userId: row.userId, drop }
  }
  return aim
}

const contains = (box: { left: number; right: number; top: number; bottom: number }, { x, y }: Point) =>
  x > box.left && x < box.right && y > box.top && y < box.bottom

/** The closest row the viewer may plan on, and how far below its first card the pointer is. */
function nearestRow(board: HTMLElement, y: number, canEdit: (userId: string) => boolean) {
  let best: { userId: Id<"users">; y: number; distance: number } | null = null
  for (const row of board.querySelectorAll<HTMLElement>("[data-person]")) {
    const userId = row.dataset.person as Id<"users">
    if (!canEdit(userId)) continue
    const { top, bottom } = row.getBoundingClientRect()
    const distance = Math.max(top - y, y - bottom, 0)
    if (!best || distance < best.distance) best = { userId, y: y - top - CARDS_TOP, distance }
  }
  return best
}

/** Keeps scrolling while something is held near an edge. */
function scroller() {
  let state: ScrollEdges = { armed: false, since: null, at: 0 }
  return {
    scroll(board: HTMLElement, { held, start, last }: Press, railWidth: number, now: number): boolean {
      const box = board.getBoundingClientRect()
      const { left: outerLeft, right, top, bottom } = box
      const days = { outerLeft, left: outerLeft + railWidth, right, top, bottom }
      // On the way in from the side panel the right edge is only passed.
      const speed = edgeSpeed(days, last, { onlyLeft: held.kind === "task" })
      if (speed.x === 0 && speed.y === 0) {
        state = { armed: true, since: null, at: now }
        return false
      }
      if (!state.armed && !isHeadingFor(speed, start, last)) return false
      const since = state.since ?? now
      const px = 0.42 * Math.min(50, now - (state.since === null ? now : state.at))
      const ramp = Math.min(1, (now - since - 250) / 600)
      state = { ...state, since, at: now }
      if (ramp <= 0 || px === 0) return false
      const by = (direction: number) => direction && Math.sign(direction) * Math.max(1, Math.round(px * ramp))
      const { scrollLeft, scrollTop } = board
      board.scrollBy(by(speed.x), by(speed.y))
      return board.scrollLeft !== scrollLeft || board.scrollTop !== scrollTop
    },
  }
}
