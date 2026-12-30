import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NestedGroup, TaskRowModel } from "@/components/task-view/row-model"
import type { CellContext, RowNest } from "@/components/task-view/row-parts"
import { ClientSpotlight, GroupCount } from "@/components/task-view/client-spotlight"
import { PlaceCell } from "@/components/task-view/place-cell"

const row = (_id: string, client: string | null, category: string | null = null, more: object = {}) =>
  ({
    task: { _id, parentTaskId: null, projectId: client && `${client}-site`, workCategoryId: category, ...more },
    client: client && { _id: client, name: client.toUpperCase() },
    project: client && { _id: `${client}-site` },
    workCategory: category && { _id: category, name: category },
  }) as unknown as TaskRowModel

const openMenu = vi.fn()
const onFilterClient = vi.fn()
const ctx = (more: Partial<CellContext> = {}) =>
  ({ openMenu, onFilterClient, clientFilter: null, canEditBilling: true, ...more }) as unknown as CellContext
const cell = (r: TaskRowModel, c = ctx(), nest?: RowNest) => render(<PlaceCell row={r} ctx={c} nest={nest} />)

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe("PlaceCell", () => {
  it("says client and category; a press filters to the client and opens nothing", () => {
    const opened = vi.fn()
    render(<div onClick={opened}><PlaceCell row={row("a", "arlo", "Design")} ctx={ctx()} nest={undefined} /></div>)
    const button = screen.getByRole("button")
    expect(button.textContent).toBe("ARLO · Design")
    expect(button.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(button)
    expect(onFilterClient).toHaveBeenCalledExactlyOnceWith("arlo")
    expect(openMenu).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
  })

  it("is pressed while the list is filtered to that client", () => {
    cell(row("a", "arlo"), ctx({ clientFilter: new Set(["arlo"]) }))
    expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("true")
  })

  it("is plain text in a list without filters", () => {
    const { container } = cell(row("a", "arlo", "Design"), ctx({ onFilterClient: undefined }))
    expect(screen.queryByRole("button")).toBeNull()
    expect(container.textContent).toBe("ARLO · Design")
  })

  it("without a project it offers to set one, to admins only", () => {
    const { unmount } = cell(row("a", null))
    const button = screen.getByRole("button", { name: "Set project" })
    // One icon, not a field as wide as the column.
    expect(button.dataset.size).toBe("icon-sm")
    fireEvent.click(button)
    expect(openMenu).toHaveBeenCalledWith("project", "a", expect.anything())
    unmount()
    expect(cell(row("a", null), ctx({ canEditBilling: false })).container.textContent).toBe("")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("where the client is said elsewhere, the category is left and can be changed", () => {
    cell(row("a", "arlo", "Design"), ctx({ place: { client: false, category: true } }))
    fireEvent.click(screen.getByRole("button", { name: "Category: Design" }))
    expect(openMenu).toHaveBeenCalledWith("category", "a", expect.anything())
    cleanup()
    const { container } = cell(row("a", "arlo", "Design"), ctx({ place: { client: false, category: true }, canEditBilling: false }))
    expect(container.textContent).toBe("Design")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("a sub-task says only what differs from its parent", () => {
    const parentRow = row("p", "arlo", "Design")
    const nest = { parent: { _id: "p", projectId: "arlo-site" }, parentRow } as unknown as RowNest
    const child = (category: string | null) => row("c", "arlo", category, { parentTaskId: "p" })
    expect(cell(child("Design"), ctx(), nest).container.textContent).toBe("")
    cleanup()
    expect(cell(child("Copy"), ctx(), nest).container.textContent).toBe("Copy")
    cleanup()
    expect(cell(child(null), ctx(), nest).container.textContent).toBe("")
  })
})

describe("ClientSpotlight", () => {
  const rows = [row("a", "arlo"), row("b", "kairos"), row("c", "arlo"), row("d", null)]
  const group = { count: 4, blocks: rows.map((r) => ({ row: r, subtasks: [] })) } as unknown as NestedGroup
  const rendered = vi.fn()
  const Row = ({ of }: { of: TaskRowModel }) => {
    rendered()
    return (
      <div data-task-id={of.task._id} data-client={of.client?._id}>
        {of.client ? <button type="button" data-client-name={of.client.name}>{of.task._id}</button> : null}
      </div>
    )
  }
  const list = rows.map((r) => <Row key={r.task._id} of={r} />)
  const Page = ({ enabled = true }: { enabled?: boolean }) => (
    <ClientSpotlight enabled={enabled}>
      <p data-testid="count"><GroupCount group={group} /></p>
      {list}
    </ClientSpotlight>
  )
  const dimmed = () => [...document.querySelectorAll("[data-dimmed]")].map((el) => el.getAttribute("data-task-id"))
  const count = () => screen.getByTestId("count").textContent
  const rest = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it("after a moment dims the other clients and counts this one, without rendering a row", () => {
    render(<Page />)
    fireEvent.pointerOver(screen.getByText("a"))
    rest(300)
    expect(dimmed()).toEqual([])
    rest(200)
    expect(dimmed()).toEqual(["b", "d"])
    expect(count()).toBe("2 of 4 · ARLO")
    fireEvent.pointerOut(screen.getByText("a"))
    expect(dimmed()).toEqual([])
    expect(count()).toBe("4")
    expect(rendered).toHaveBeenCalledTimes(rows.length)
  })

  it("ends with a key, also while it is still waiting", () => {
    render(<Page />)
    fireEvent.pointerOver(screen.getByText("a"))
    rest(500)
    fireEvent.keyDown(document.body, { key: "j" })
    expect(dimmed()).toEqual([])
    fireEvent.pointerOut(screen.getByText("a"))
    fireEvent.pointerOver(screen.getByText("a"))
    fireEvent.keyDown(document.body, { key: "j" })
    rest(1000)
    expect(dimmed()).toEqual([])
  })

  it("does not come back when the filter a press has set is cleared again", () => {
    // The name keeps its click from the row.
    const Names = ({ enabled = true }: { enabled?: boolean }) => (
      <div><ClientSpotlight enabled={enabled}><div onClick={(e) => e.stopPropagation()}>{list}</div></ClientSpotlight></div>
    )
    const { rerender } = render(<Names />)
    fireEvent.pointerOver(screen.getByText("a"))
    rest(500)
    expect(dimmed()).toEqual(["b", "d"])
    fireEvent.click(screen.getByText("a"))
    rerender(<Names enabled={false} />)
    rerender(<Names />)
    rest(1000)
    expect(dimmed()).toEqual([])
  })

  it("not for a pointer passing by, a press, a finger, or while it is off", () => {
    const { rerender } = render(<Page />)
    fireEvent.pointerOver(screen.getByText("a"))
    fireEvent.pointerOut(screen.getByText("a"))
    rest(1000)
    expect(dimmed()).toEqual([])
    fireEvent.pointerOver(screen.getByText("a"))
    fireEvent.click(screen.getByText("a"))
    rest(1000)
    expect(dimmed()).toEqual([])
    rerender(<Page enabled={false} />)
    fireEvent.pointerOver(screen.getByText("a"))
    rest(1000)
    expect(dimmed()).toEqual([])
  })
})
