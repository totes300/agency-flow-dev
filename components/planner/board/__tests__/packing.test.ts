import { describe, expect, it } from "vitest"
import { CARD_HEIGHT, LANE_HEIGHT } from "../measures"
import { dropOrder, freeTop, stack } from "../packing"
import { AXIS } from "./fixture"

const card = (_id: string, laneOrder: number, startDate: string, endDate = startDate) => ({ _id, laneOrder, startDate, endDate })
const lanesOf = (cards: ReturnType<typeof card>[]) =>
  Object.fromEntries(stack(AXIS, cards).map(({ item, lane }) => [item._id, lane]))

describe("stack", () => {
  it("goes by order, never by dates", () => {
    const first = card("first", 1, "2026-12-30", "2026-12-31")
    const second = card("second", 2, "2026-12-28", "2026-12-30")
    expect(lanesOf([second, first])).toEqual({ first: 0, second: 1 })
    // Pulling the second one shorter or longer moves nobody else.
    expect(lanesOf([{ ...second, endDate: "2027-01-05" }, first])).toEqual({ first: 0, second: 1 })
  })

  it("fills the first gap that fits", () => {
    expect(lanesOf([card("a", 1, "2026-12-28"), card("b", 2, "2026-12-28"), card("c", 3, "2026-12-29")])).toEqual({ a: 0, b: 1, c: 0 })
  })

  it("leaves room under the cards of a day", () => {
    const placed = stack(AXIS, [card("a", 1, "2026-12-28"), card("b", 2, "2026-12-28")])
    expect(freeTop(placed, 0)).toBe(2 * LANE_HEIGHT)
    expect(freeTop(placed, 1)).toBe(0)
  })
})

describe("dropOrder", () => {
  const placed = stack(AXIS, [card("a", 1, "2026-12-28"), card("b", 2, "2026-12-28")])
  const monday = { from: 0, to: 0 }

  it("goes above the first card whose middle is below the pointer", () => {
    expect(dropOrder(placed, monday, 0, null).order).toBe(0)
    expect(dropOrder(placed, monday, CARD_HEIGHT / 2 + 1, null).order).toBe(1.5)
    expect(dropOrder(placed, monday, 500, null).order).toBe(3)
  })

  it("keeps the order when nothing is in the way or it already fits", () => {
    expect(dropOrder(placed, { from: 3, to: 3 }, 0, 7).order).toBeNull()
    expect(dropOrder(placed, monday, 500, 7).order).toBeNull()
  })

  it("makes room between cards planned in the same moment", () => {
    const tied = stack(AXIS, [card("a", 5, "2026-12-28"), card("b", 5, "2026-12-28"), card("c", 5, "2026-12-28")])
    const { order, pushed } = dropOrder(tied, monday, CARD_HEIGHT / 2 + 1, null)
    const after = stack(AXIS, [
      ...tied.map(({ item }) => ({ ...item, laneOrder: pushed.find(({ id }) => id === item._id)?.order ?? item.laneOrder })),
      card("new", order!, "2026-12-28"),
    ])
    expect(after.map(({ item }) => item._id)).toEqual(["a", "new", "b", "c"])
  })
})
