import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TaskRowModel } from "@/components/task-view/row-model"
import type { CellContext, RowNest } from "@/components/task-view/row-parts"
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

  it("a client with a project has the project's card, which leaves no room for a tooltip", () => {
    cell(row("a", "arlo", "Design"))
    const button = screen.getByRole("button", { name: "ARLO · Design: show only this client" })
    expect(button.dataset.peek).toBe("project")
    expect(button.title).toBe("")
    cleanup()
    const { container } = cell(row("a", "arlo"), ctx({ onFilterClient: undefined }))
    expect(container.querySelector("[data-peek='project']")).toBeTruthy()
  })

  it("a long client name gives way before the category does; a short one is never cut", () => {
    const parts = (client: string) => {
      cleanup()
      cell(row("a", client, "Design"))
      return screen.getByRole("button").firstElementChild!.children
    }
    const [long, , category] = parts("nordlicht architekten")
    expect(long.className).toContain("truncate")
    expect(category.textContent).toBe("Design")
    expect(parts("arlo")[0].className).toBe("shrink-0")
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
