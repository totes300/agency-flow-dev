"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { useLatest } from "@/lib/hooks/use-latest"
import { useMediaQuery } from "@/lib/hooks/use-media-query"
import { mondayOfYmd, type DateSpan } from "@/lib/planner"
import { columnCount, columnsOfZoom, columnWidth, dayAt, indexFrom, nextWeek, previousWeek, type TimeAxis } from "./axis"
import { NARROW_SCREEN, RAIL_WIDTH, RAIL_WIDTH_NARROW } from "./measures"
import { pinTitles } from "./pin-titles"

/** Loads more days when the edge is closer than this. */
const EDGE_COLUMNS = 10

export type BoardView = {
  /** Goes on the scrolling element. */
  setBoard: (element: HTMLDivElement | null) => void
  boardRef: RefObject<HTMLDivElement | null>
  axis: TimeAxis
  columnWidth: number
  railWidth: number
  /** The first day in view. */
  leftDay: string
  /** The last day in view. */
  rightDay: string
  onScroll: () => void
  /** Scrolls until the day is the first one in view. */
  showDay: (day: string, options?: { smooth?: boolean }) => void
  /** Only when the day is not in view. */
  revealDay: (day: string) => void
  previous: () => void
  next: () => void
  /** The zoom is about to change: it starts on the Monday of the week in view. */
  keepWeek: () => void
}

/**
 * Where the board stands: one continuous canvas that grows at its edges and is
 * never paged. Whatever changes the columns (more days, another zoom, weekends,
 * the board's width) keeps the days in view where they were.
 */
export function useBoardView({
  window: { startDate, endDate },
  zoom,
  weekends,
  anchorYmd,
  extendBack,
  extendForward,
  loadAround,
}: {
  window: DateSpan
  zoom: PlannerZoom
  weekends: boolean
  /** The Monday the board starts on. */
  anchorYmd: string
  extendBack: () => void
  extendForward: () => void
  loadAround: (day: string) => void
}): BoardView {
  const boardRef = useRef<HTMLDivElement | null>(null)
  const [board, setBoardState] = useState<HTMLDivElement | null>(null)
  const setBoard = useCallback((element: HTMLDivElement | null) => {
    boardRef.current = element
    setBoardState(element)
  }, [])

  const railWidth = useMediaQuery(NARROW_SCREEN) ? RAIL_WIDTH_NARROW : RAIL_WIDTH
  const [boardWidth, setBoardWidth] = useState(0)
  useLayoutEffect(() => {
    if (!board) return
    const measure = () => setBoardWidth(board.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(board)
    return () => observer.disconnect()
  }, [board])

  const axis = useMemo<TimeAxis>(() => ({ start: startDate, end: endDate, weekends }), [startDate, endDate, weekends])
  const width = columnWidth(zoom, weekends, boardWidth - railWidth)
  const columnsInView =
    boardWidth === 0
      ? columnsOfZoom(zoom, weekends)
      : Math.max(1, Math.floor((boardWidth - railWidth) / width))

  const [leftDay, setLeftDay] = useState(anchorYmd)
  const leftDayRef = useRef(anchorYmd)
  /** Where a smooth scroll is heading, so a second click on Next goes one week further. */
  const headingRef = useRef<string | null>(null)
  /** The day to stand on once the columns have changed. */
  const targetRef = useRef<string | null>(null)
  const extendedRef = useRef<TimeAxis | null>(null)
  const latestRef = useLatest({ axis, width })

  const setLeft = useCallback((day: string) => {
    leftDayRef.current = day
    setLeftDay(day)
  }, [])

  const showDay = useCallback(
    (day: string, { smooth = false }: { smooth?: boolean } = {}) => {
      const element = boardRef.current
      const { axis: shown, width: columnPx } = latestRef.current
      if (!element) return
      if (day < shown.start || day > shown.end) {
        targetRef.current = day
        loadAround(day)
        return
      }
      const left = indexFrom(shown, day) * columnPx
      if (left > element.scrollWidth - element.clientWidth) {
        // Too close to the last loaded day to stand at the left.
        targetRef.current = day
        extendForward()
        return
      }
      // The columns are about to change (another zoom): this is the day to stand on then.
      if (targetRef.current !== null) targetRef.current = day
      headingRef.current = smooth && Math.abs(left - element.scrollLeft) > 1 ? day : null
      element.scrollTo({ left, behavior: smooth ? "smooth" : "auto" })
    },
    [extendForward, latestRef, loadAround],
  )

  // Before paint: the cards already sit on their new columns, the scroll follows, and nothing slides.
  const drawnRef = useRef<{ axis: TimeAxis; width: number } | null>(null)
  useLayoutEffect(() => {
    if (!board || boardWidth === 0) return
    const drawn = drawnRef.current
    drawnRef.current = { axis, width }
    const target = targetRef.current
    targetRef.current = null
    const grew = drawn && drawn.width === width && drawn.axis.weekends === axis.weekends && target === null
    if (grew && drawn.axis === axis) return

    withoutMotion(board, () => {
      if (grew) {
        board.scrollLeft += indexFrom(axis, drawn.axis.start) * width
      } else {
        const day = target ?? leftDayRef.current
        const left = indexFrom(axis, day) * width
        board.scrollLeft = left
        setLeft(day)
        if (left > board.scrollWidth - board.clientWidth) {
          // Too few days are loaded after it to stand there: again once there are more.
          targetRef.current = day
          extendForward()
        }
      }
      pinTitles(board)
    })
    // The jump stopped a smooth scroll that was under way.
    if (grew && headingRef.current) showDay(headingRef.current, { smooth: true })
  }, [axis, board, boardWidth, extendForward, setLeft, showDay, width])

  // Cards that moved or were added since.
  useLayoutEffect(() => {
    if (board) pinTitles(board)
  })

  const onScroll = useCallback(() => {
    const element = boardRef.current
    if (!element) return
    const { axis: shown, width: columnPx } = latestRef.current
    const left = Math.round(element.scrollLeft / columnPx)
    const last = columnCount(shown) - 1
    const day = dayAt(shown, Math.max(0, Math.min(last, left)))
    if (day !== leftDayRef.current) setLeft(day)
    pinTitles(element)

    if (extendedRef.current === shown) return
    if (left < EDGE_COLUMNS) extendBack()
    else if ((element.scrollWidth - element.clientWidth) / columnPx - left < EDGE_COLUMNS) extendForward()
    else return
    extendedRef.current = shown
  }, [extendBack, extendForward, latestRef, setLeft])

  useEffect(() => {
    if (!board) return
    const arrive = () => { headingRef.current = null }
    board.addEventListener("scrollend", arrive)
    // Taking over by hand ends the ride.
    board.addEventListener("wheel", arrive, { passive: true })
    return () => {
      board.removeEventListener("scrollend", arrive)
      board.removeEventListener("wheel", arrive)
    }
  }, [board])

  const standing = () => headingRef.current ?? leftDayRef.current

  const revealDay = useCallback(
    (day: string) => {
      const element = boardRef.current
      if (!element) return
      const { axis: shown, width: columnPx } = latestRef.current
      const left = indexFrom(shown, day) * columnPx - element.scrollLeft
      const isInView = left >= -1 && left + columnPx <= element.clientWidth - railWidth + 1
      if (!isInView) showDay(mondayOfYmd(day))
    },
    [latestRef, railWidth, showDay],
  )
  const previous = useCallback(() => showDay(previousWeek(standing()), { smooth: true }), [showDay])
  const next = useCallback(() => showDay(nextWeek(standing()), { smooth: true }), [showDay])
  const keepWeek = useCallback(() => { targetRef.current = mondayOfYmd(standing()) }, [])

  const rightIndex = Math.min(columnCount(axis) - 1, indexFrom(axis, leftDay) + columnsInView - 1)
  return {
    setBoard,
    boardRef,
    axis,
    columnWidth: width,
    railWidth,
    leftDay,
    rightDay: dayAt(axis, rightIndex),
    onScroll,
    showDay,
    revealDay,
    previous,
    next,
    keepWeek,
  }
}

/** Cards slide to a new place; not when the whole board changes under them. */
export function withoutMotion(board: HTMLElement, change: () => void): void {
  board.dataset.still = ""
  change()
  // The browser has to take the new places in while sliding is off.
  void board.offsetWidth
  delete board.dataset.still
}
