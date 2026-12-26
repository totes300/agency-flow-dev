/** When a held card scrolls the board. Pure; use-board-drag.ts does the scrolling. */

export type ScrollEdges = {
  /** It has been away from the edges, so coming back to one is meant. */
  armed: boolean
  since: number | null
  at: number
}

type Point = { x: number; y: number }
/** The days in view; the names are between `outerLeft` and `left`. */
type Days = { outerLeft: number; left: number; right: number; top: number; bottom: number }

const EDGE = 28
/** The day names cover the top. */
const TOP_EDGE = 50
/** The way it has to move before an edge it was picked up at counts. */
const HEADING = 10

/** −1, 0 or 1 in each direction. */
export function edgeSpeed(days: Days, { x, y }: Point, { onlyLeft }: { onlyLeft: boolean }): Point {
  const isOnBoard = y > days.top && y < days.bottom && x < days.right + 4 && x > days.outerLeft
  if (!isOnBoard) return { x: 0, y: 0 }
  return {
    x: x < days.left + EDGE ? -1 : x > days.right - EDGE && !onlyLeft ? 1 : 0,
    y: y < days.top + TOP_EDGE ? -1 : y > days.bottom - EDGE ? 1 : 0,
  }
}

/** Picked up right at an edge: only scroll when it is pulled further that way. */
export function isHeadingFor(speed: Point, start: Point, now: Point): boolean {
  return (
    (speed.x < 0 && now.x < start.x - HEADING) ||
    (speed.x > 0 && now.x > start.x + HEADING) ||
    (speed.y < 0 && now.y < start.y - HEADING) ||
    (speed.y > 0 && now.y > start.y + HEADING)
  )
}
