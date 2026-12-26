import { expect, it } from "vitest"
import { edgeSpeed, isHeadingFor } from "../edge-scroll"

const DAYS = { outerLeft: 0, left: 172, right: 1000, top: 0, bottom: 600 }

it("scrolls near an edge, and also over the names", () => {
  expect(edgeSpeed(DAYS, { x: 500, y: 300 }, { onlyLeft: false })).toEqual({ x: 0, y: 0 })
  expect(edgeSpeed(DAYS, { x: 60, y: 300 }, { onlyLeft: false })).toEqual({ x: -1, y: 0 })
  expect(edgeSpeed(DAYS, { x: 990, y: 590 }, { onlyLeft: false })).toEqual({ x: 1, y: 1 })
})

it("does not run away with a task on its way in from the side panel", () => {
  expect(edgeSpeed(DAYS, { x: 990, y: 300 }, { onlyLeft: true })).toEqual({ x: 0, y: 0 })
})

it("waits until a card picked up at an edge is pulled further that way", () => {
  expect(isHeadingFor({ x: 1, y: 0 }, { x: 985, y: 300 }, { x: 980, y: 300 })).toBe(false)
  expect(isHeadingFor({ x: 1, y: 0 }, { x: 975, y: 300 }, { x: 990, y: 300 })).toBe(true)
})
