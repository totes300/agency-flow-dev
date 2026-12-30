// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { FilterChips, type FacetContext } from "@/components/task-view/filter-menu"
import { indexRefs, type WorkspaceRefs } from "@/components/task-view/row-model"
import type { ListFilter } from "@/components/task-view/view-state"

const index = indexRefs({
  me: "u1", orgTaskKey: "KON", statuses: [], labels: [], projects: [], clients: [], members: [], workCategories: [],
} as unknown as WorkspaceRefs)
const chips = [1, 2, 3].map((priority): ListFilter => ({ property: "priority", operator: "isNot", values: [String(priority)] }))
const ctx = (count: number): FacetContext => ({ rows: [], chips: chips.slice(0, count), index, me: "u1", onChange: () => {} })
const Toolbar = ({ count }: { count: number }) => (
  <>
    <div data-testid="toolbar"><FilterChips ctx={ctx(count)} placement="toolbar" /></div>
    <div data-testid="under"><FilterChips ctx={ctx(count)} placement="underToolbar" /></div>
  </>
)
const classesOf = (place: string) => screen.getByTestId(place).firstElementChild?.className.split(" ") ?? null

afterEach(cleanup)

it.each([[1, "@2xl"], [2, "@4xl"]])("%i chips stand in a toolbar that is wide enough, and under a narrower one", (count, from) => {
  render(<Toolbar count={count} />)
  expect(classesOf("toolbar")).toEqual(expect.arrayContaining(["hidden", `${from}:flex`]))
  expect(classesOf("under")).toContain(`${from}:hidden`)
})

it("more of them always have their own row", () => {
  render(<Toolbar count={3} />)
  expect(classesOf("toolbar")).toBeNull()
  expect(classesOf("under")?.some((c) => c.endsWith("hidden"))).toBe(false)
})

it("a list without that toolbar shows them at every width", () => {
  render(<div data-testid="alone"><FilterChips ctx={ctx(1)} /></div>)
  expect(classesOf("alone")?.some((c) => c.endsWith("hidden"))).toBe(false)
})
