import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { PAGE_FOLDS, SEARCH_FOLDS, SUBTASK_FOLDS, useFolds, type FoldRule } from "@/components/task-view/use-folds"

const parent = "p" as Id<"tasks">
const folds = (rule: FoldRule) => renderHook(() => useFolds(rule)).result

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

it("sub-tasks are folded until somebody unfolds them, per group, and the browser remembers it", () => {
  const first = folds(SUBTASK_FOLDS)
  expect(first.current.isFolded("todo", parent)).toBe(true)
  act(() => first.current.toggle("todo", parent))
  expect(first.current.isFolded("todo", parent)).toBe(false)
  expect(first.current.isFolded("doing", parent)).toBe(true)

  const later = folds(SUBTASK_FOLDS)
  expect(later.current.isFolded("todo", parent)).toBe(false)
  act(() => later.current.toggle("todo", parent))
  expect(folds(SUBTASK_FOLDS).current.isFolded("todo", parent)).toBe(true)
})

it("what was folded when open was the default does not unfold anything now", () => {
  window.localStorage.setItem("task-list-collapsed-parents", JSON.stringify(["todo:p"]))
  expect(folds(SUBTASK_FOLDS).current.isFolded("todo", parent)).toBe(true)
  expect(folds(PAGE_FOLDS).current.isFolded("todo", parent)).toBe(true)
})

it("a search shows everything and leaves no trace", () => {
  const search = folds(SEARCH_FOLDS)
  expect(search.current.isFolded("todo", parent)).toBe(false)
  act(() => search.current.toggle("todo", parent))
  expect(search.current.isFolded("todo", parent)).toBe(true)
  expect(window.localStorage.length).toBe(0)
})

it("unfold opens whatever the default, and twice is the same as once", () => {
  for (const rule of [SUBTASK_FOLDS, PAGE_FOLDS]) {
    const result = folds(rule)
    act(() => result.current.unfold("todo", parent))
    act(() => result.current.unfold("todo", parent))
    expect(result.current.isFolded("todo", parent)).toBe(false)
  }
})

it("survives a broken entry", () => {
  window.localStorage.setItem("task-list-open-parents", "{")
  expect(folds(SUBTASK_FOLDS).current.isFolded("todo", parent)).toBe(true)
})
