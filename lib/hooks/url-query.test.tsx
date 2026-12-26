import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { patchQuery, replaceQuery } from "./url-query"
import { usePlannerPanelFilters } from "./use-planner-panel-filters"
import { usePlannerQueryArgs } from "./use-planner-query-args"
import { useUrlDebouncedParam } from "./use-url-debounced-param"

/** What `useSearchParams` gives: the address of the last render, here kept behind on purpose. */
let rendered = ""
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(rendered) }))

beforeEach(() => {
  rendered = ""
  window.history.replaceState(null, "", "/planner")
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("patchQuery", () => {
  it("changes only what it is given", () => {
    expect(patchQuery("?zoom=1m&week=2027-W01", { week: null, users: "a,b" })).toBe("?zoom=1m&users=a%2Cb")
    expect(patchQuery("?zoom=1m", { zoom: null })).toBe("")
  })

  // The lost click on "Month": the week was written from the address of an older render.
  it("loses a change when two writers start from the same older address", () => {
    const seen = ""
    const afterClick = patchQuery(seen, { zoom: "1m" })
    expect(patchQuery(seen, { week: null })).toBe("")
    expect(patchQuery(afterClick, { week: null })).toBe("?zoom=1m")
  })
})

it("does not touch the address when nothing changes", () => {
  window.history.replaceState(null, "", "/planner?users=a,b")
  const write = vi.spyOn(window.history, "replaceState")
  replaceQuery({ users: "a,b", week: null })
  expect(write).not.toHaveBeenCalled()
})

describe("writers that have not rendered since the last change", () => {
  it("keep the zoom when the week is written after it", () => {
    const { result } = renderHook(() => usePlannerQueryArgs())
    const { setZoom, commitAnchor } = result.current
    act(() => setZoom("1m"))
    act(() => commitAnchor("2030-01-09"))
    expect(window.location.search).toBe("?zoom=1m&week=2030-W02")
  })

  it("keep the zoom when the side panel's filters change", () => {
    const page = renderHook(() => usePlannerQueryArgs())
    const side = renderHook(() => usePlannerPanelFilters())
    act(() => page.result.current.setZoom("1m"))
    act(() => side.result.current.setOrder("old"))
    act(() => side.result.current.setClientIds(["c1"]))
    expect(window.location.search).toBe("?zoom=1m&order=old&clients=c1")
  })

  it("keep the zoom when a typed search is written", () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useUrlDebouncedParam("q"))
    act(() => result.current[1]("seo"))
    replaceQuery({ zoom: "1m" })
    act(() => vi.advanceTimersByTime(250))
    expect(window.location.search).toBe("?zoom=1m&q=seo")
    expect(result.current[0]).toBe("seo")
  })
})
