import { assignLanes, type DateSpan } from "@/lib/planner"
import { visibleSpan, type IndexSpan, type TimeAxis } from "./axis"
import { LANE_HEIGHT, CARD_HEIGHT, CARDS_BOTTOM, CARDS_TOP } from "./measures"

/**
 * Where a person's cards sit under each other. By `laneOrder` only, never by
 * dates: pulling or moving one card must not reshuffle its neighbours. Pure.
 */

export type Stackable = DateSpan & { _id: string; laneOrder: number }

export type Placed<T> = IndexSpan & {
  item: T
  /** 0 = right under the hours line. */
  lane: number
}

const byOrder = (a: Stackable, b: Stackable) => a.laneOrder - b.laneOrder || (a._id < b._id ? -1 : 1)

/** The cards that are on the board, each in the first gap that fits, in stacking order. */
export function stack<T extends Stackable>(axis: TimeAxis, items: readonly T[]): Placed<T>[] {
  const visible = [...items].sort(byOrder).flatMap((item) => {
    const span = visibleSpan(axis, item)
    return span ? [{ item, ...span }] : []
  })
  const lanes = assignLanes(visible.map(({ from, to }, order) => ({ startIdx: from, endIdx: to, order })))
  return visible.map((placed, i) => ({ ...placed, lane: lanes[i] }))
}

export function stackHeight(placed: readonly { lane: number }[]): number {
  const lanes = Math.max(1, ...placed.map(({ lane }) => lane + 1))
  return CARDS_TOP + lanes * LANE_HEIGHT - (LANE_HEIGHT - CARD_HEIGHT) + CARDS_BOTTOM
}

/** The first free place under the cards of a day, as a distance from the first card's top. */
export function freeTop(placed: readonly Placed<unknown>[], column: number): number {
  const lanes = placed.filter(({ from, to }) => from <= column && to >= column).map(({ lane }) => lane + 1)
  return Math.max(0, ...lanes) * LANE_HEIGHT
}

export type DropOrder = {
  /** Null = its own order already puts it there. */
  order: number | null
  /** Cards below that had the same order (made in one go), pushed down to make room. */
  pushed: { id: string; order: number }[]
}

const KEEP: DropOrder = { order: null, pushed: [] }

/**
 * The stacking order of a card dropped at `y` (from the first card's top) over
 * the columns of `span`: above the first card whose middle is below the pointer.
 */
export function dropOrder(
  others: readonly Placed<Stackable>[],
  span: IndexSpan,
  y: number,
  currentOrder: number | null,
): DropOrder {
  const met = others.filter(({ from, to }) => from <= span.to && to >= span.from)
  if (met.length === 0) return KEEP
  const found = met.findIndex(({ lane }) => y < lane * LANE_HEIGHT + CARD_HEIGHT / 2)
  const at = found === -1 ? met.length : found
  const above = at > 0 ? met[at - 1].item.laneOrder : -Infinity
  const below = at < met.length ? met[at].item.laneOrder : Infinity
  if (currentOrder !== null && currentOrder > above && currentOrder < below) return KEEP
  if (above === -Infinity) return { order: below - 1, pushed: [] }
  if (below === Infinity) return { order: above + 1, pushed: [] }
  const middle = (above + below) / 2
  if (middle > above && middle < below) return { order: middle, pushed: [] }

  // No room between them: they were planned in the same moment.
  const order = above + 1
  let next = order
  const pushed: DropOrder["pushed"] = []
  for (const { item } of met.slice(at)) {
    if (item.laneOrder > next) break
    next += 1
    pushed.push({ id: item._id, order: next })
  }
  return { order, pushed }
}
