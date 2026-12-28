import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { PageTaskCell, PageTaskRow } from "@/convex/sitemap/read"
import type { TaskCategory } from "@/convex/tasks/model"
import { PageTable } from "@/components/task-view/page-table"
import { pageLines, pageProgress, pageTaskOrder, usualPeople } from "@/components/task-view/page-table-model"
import type { TaskRowModel } from "@/components/task-view/row-model"

afterEach(cleanup)

/** How wide the place of the table is. */
let room = 1200
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private report: () => void) {}
    observe(el: Element) {
      Object.defineProperty(el, "clientWidth", { value: room, configurable: true })
      this.report()
    }
    disconnect() {}
  },
)

const JOBS = ["Wireframe", "Copy", "Design", "Web"].map((name) => ({ key: name.toLowerCase(), name }))
const pid = (s: string) => s as Id<"sitemapPages">
const tid = (s: string) => s as Id<"tasks">

type State = TaskCategory | "hidden" | "none"
const models = new Map<string, TaskRowModel>()

/** A task is named after its page and job: "home:design". */
function page(name: string, parent: string | null, level: number, states: State[] = [], removed = false): PageTaskRow {
  const cells = JOBS.map(({ key }, i): PageTaskCell => {
    const state = states[i] ?? "none"
    if (state === "hidden" || state === "none") return { job: key, state }
    const task = { _id: tid(`${name}:${key}`) } as TaskRowModel["task"]
    models.set(task._id, {
      task,
      category: state,
      status: { name: state === "started" ? "In progress" : state, color: "blue", icon: { kind: "ring" } },
      assignees: [{ _id: "u1", name: "Anna", imageUrl: null }],
    } as unknown as TaskRowModel)
    return { job: key, state: "task", task }
  })
  return { pageId: pid(name), parentPageId: parent ? pid(parent) : null, name, level, removed, cells }
}

const ROWS = [
  page("home", null, 0, ["completed", "completed", "started", "unstarted"]),
  page("work", "home", 1, ["completed", "canceled", "unstarted", "hidden"]),
  page("coaching", "work", 2, ["unstarted"]),
  page("deep", "coaching", 3, ["unstarted"]),
  page("teams", "work", 2),
  page("about", "home", 1),
  page("old", null, 0, ["started"], true),
]
const open = () => false
const categoryOf = (id: Id<"tasks">) => models.get(id)?.category ?? null
const names = (lines: ReturnType<typeof pageLines>) => lines.pages.map((l) => l.row.name)

describe("pageLines", () => {
  it("keeps the tree order and puts deleted pages apart", () => {
    const lines = pageLines(ROWS, open)
    expect(names(lines)).toEqual(["home", "work", "coaching", "deep", "teams", "about"])
    expect(lines.removed.map((r) => r.name)).toEqual(["old"])
  })

  it("draws lines only from the third level on, down to the last sibling", () => {
    expect(pageLines(ROWS, open).pages.map((l) => l.trail)).toEqual([[], [], [true], [true, false], [false], []])
  })

  it("folds everything under a page, and never Home", () => {
    const folded = pageLines(ROWS, (id) => id === "work" || id === "home")
    expect(names(folded)).toEqual(["home", "work", "about"])
    expect(folded.pages[0].folds).toBe(false)
    expect(folded.pages[1]).toMatchObject({ folds: true, folded: true, under: 3 })
    expect(names(pageLines(ROWS, (id) => id === "coaching"))).toEqual(["home", "work", "coaching", "teams", "about"])
  })

  it("steps through the tasks on screen only", () => {
    const order = pageTaskOrder(pageLines(ROWS, (id) => id === "work"))
    expect(order).toEqual(["home:wireframe", "home:copy", "home:design", "home:web", "work:wireframe", "work:copy", "work:design", "old:wireframe"])
  })
})

it("counts the done ones, and leaves canceled ones out of both numbers", () => {
  expect(pageProgress(ROWS[0], categoryOf)).toEqual({ done: 2, total: 4 })
  expect(pageProgress(ROWS[1], categoryOf)).toEqual({ done: 1, total: 3 })
  expect(pageProgress(ROWS[4], categoryOf)).toEqual({ done: 0, total: 4 })
})

describe("usualPeople", () => {
  const usual = (teams: Record<string, string[]>) =>
    usualPeople(ROWS, (id) => (teams[id] ?? []).map((_id) => ({ _id: _id as Id<"users"> }))).get("copy")?.map((p) => p._id)

  it("is who has more than half of the job's tasks, in any order", () => {
    expect(usual({ "home:copy": ["a", "b"], "work:copy": ["b", "a"] })).toHaveLength(2)
    expect(usual({ "home:copy": ["a"], "work:copy": ["b"] })).toBeUndefined()
    expect(usual({ "home:copy": ["a"] })).toBeUndefined()
    expect(usual({})).toBeUndefined()
  })
})

describe("PageTable", () => {
  const people = () => usualPeople(ROWS, (id) => models.get(id)?.assignees ?? [])
  const table = (props: Partial<Parameters<typeof PageTable>[0]> = {}) => {
    const { pages, removed } = pageLines(ROWS, open)
    const handlers = { onOpen: vi.fn(), onToggle: vi.fn() }
    render(
      <PageTable jobs={JOBS} pages={pages} removed={removed} people={people()} rowOf={(id) => models.get(id)} beside={false} focusedId={null} openId={null} {...handlers} {...props} />,
    )
    return handlers
  }
  const rowNamed = (name: string) => screen.getByRole("rowheader", { name: new RegExp(`${name}$`) }).closest<HTMLElement>("[role='row']")!

  it("names a cell in full and opens its task", () => {
    const { onOpen } = table({ openId: "home:design" })
    const cell = screen.getByRole("button", { name: "home, Design, In progress, Anna" })
    expect(cell.getAttribute("aria-current")).toBe("true")
    fireEvent.click(cell)
    expect(onOpen).toHaveBeenCalledWith("home:design")
    expect(within(rowNamed("home")).getByText("2/4")).toBeTruthy()
  })

  it("has no words for a task not started, and no count before one is done", () => {
    table()
    expect(within(rowNamed("home")).getByText("In progress")).toBeTruthy()
    expect(screen.queryByText("unstarted")).toBeNull()
    expect(within(rowNamed("work")).getByText("completed")).toBeTruthy()
    expect(screen.getByRole("button", { name: "home, Web, unstarted, Anna" }).textContent).toBe("")
    expect(within(rowNamed("coaching")).queryByText("0/4")).toBeNull()
  })

  it("names the people once in the header, and in a cell only where they differ", () => {
    const task = models.get("work:wireframe")!
    models.set("work:wireframe", { ...task, assignees: [{ _id: "u2", name: "Ben", imageUrl: null }] } as unknown as TaskRowModel)
    table()
    models.set("work:wireframe", task)
    expect(within(screen.getByRole("columnheader", { name: /Wireframe/ })).getByLabelText("Anna")).toBeTruthy()
    expect(within(rowNamed("work")).getByLabelText("Ben")).toBeTruthy()
    expect(within(rowNamed("home")).queryByLabelText("Anna")).toBeNull()
  })

  it("says only that a hidden task is there, with nothing to press", () => {
    table({ onCreate: vi.fn() })
    const cell = within(rowNamed("work")).getAllByRole("cell")[3]
    expect(cell.textContent).toContain("there is a task here that you can’t see")
    expect(within(cell).queryByRole("button")).toBeNull()
  })

  it("offers an empty cell to those who may create, once per press, and not on a deleted page", async () => {
    let finish = () => {}
    const onCreate = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    table({ onCreate })
    const add = screen.getByRole("button", { name: "Create the task teams, Copy" })
    fireEvent.click(add)
    fireEvent.click(add)
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate).toHaveBeenCalledWith("teams", "copy")
    await act(async () => finish())
    expect(screen.queryByRole("button", { name: /Create the task old/ })).toBeNull()
    expect(screen.getByText("Not in the sitemap")).toBeTruthy()
  })

  it("offers nothing without the right to create", () => {
    table()
    expect(screen.queryByRole("button", { name: /Create the task/ })).toBeNull()
  })

  it("folds with a named button", () => {
    const { onToggle } = table()
    fireEvent.click(screen.getByRole("button", { name: "Hide the pages under work" }))
    expect(onToggle).toHaveBeenCalledWith("work")
  })

  it("beside an open task drops the status text and the last column, not the names", () => {
    table({ beside: true })
    expect(screen.queryByRole("columnheader", { name: "Done" })).toBeNull()
    expect(screen.queryByText("In progress")).toBeNull()
    expect(screen.getByRole("button", { name: "home, Design, In progress, Anna" })).toBeTruthy()
  })

  it("gives up the count before the words", () => {
    room = 600
    table()
    room = 1200
    expect(screen.queryByRole("columnheader", { name: "Done" })).toBeNull()
    expect(within(rowNamed("home")).getByText("In progress")).toBeTruthy()
  })

  it("does the same where there is no room, and has a column for every job", () => {
    room = 500
    table()
    room = 1200
    expect(screen.queryByText("In progress")).toBeNull()
    expect(screen.getByRole("table").style.getPropertyValue("--page-cols")).toContain(`repeat(${JOBS.length},`)
  })
})
