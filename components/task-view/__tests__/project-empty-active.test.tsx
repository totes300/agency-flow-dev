import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { ProjectEmptyActive, emptyActiveCopy, type ProjectTaskTotals } from "@/components/task-view/project-empty-active"

const { result } = vi.hoisted(() => ({ result: { data: undefined as unknown, error: null as Error | null } }))
vi.mock("@/lib/hooks/use-optional-query", () => ({ useOptionalQuery: () => result }))

const totals = (t: Partial<ProjectTaskTotals> = {}): ProjectTaskTotals => ({
  active: 0, backlog: 0, completed: 0, canceled: 0, truncated: false, ...t,
})
const title = (t: Partial<ProjectTaskTotals>, isAdmin = true) => emptyActiveCopy(totals(t), isAdmin)?.title

describe("emptyActiveCopy", () => {
  it("everything finished: says how, and leads to All tasks", () => {
    expect(emptyActiveCopy(totals({ completed: 19 }), true)).toMatchObject({ title: "All 19 tasks are done", action: "all" })
    expect(title({ completed: 1 })).toBe("The only task is done")
    expect(title({ canceled: 2 })).toBe("All 2 tasks are canceled")
    expect(title({ completed: 3, canceled: 1 })).toBe("All 4 tasks are closed")
  })

  it("work waiting in the backlog comes before finished work", () => {
    expect(emptyActiveCopy(totals({ backlog: 3, completed: 16 }), true)).toMatchObject({
      title: "Nothing active right now",
      description: "3 tasks are waiting in the backlog, 16 are done.",
      action: "backlog",
    })
    expect(emptyActiveCopy(totals({ backlog: 1 }), true)?.description).toBe("1 task is waiting in the backlog.")
  })

  it("no tasks at all", () => {
    expect(emptyActiveCopy(totals(), true)).toMatchObject({ title: "No tasks yet", action: "create" })
  })

  it("a member hears about their own tasks, not the project's", () => {
    expect(title({ completed: 5 }, false)).toBe("All your 5 tasks are done")
    expect(title({ completed: 1 }, false)).toBe("Your only task is done")
    expect(title({}, false)).toBe("No tasks for you here")
    expect(emptyActiveCopy(totals({ backlog: 3, completed: 16 }), false)).toMatchObject({
      title: "Nothing active for you right now",
      description: "3 of your tasks are waiting in the backlog, 16 are done.",
    })
    expect(emptyActiveCopy(totals({ backlog: 1 }), false)?.description).toBe("1 of your tasks is waiting in the backlog.")
    expect(emptyActiveCopy(totals({ backlog: 3, completed: 200, truncated: true }), false)?.description).toBe(
      "You have tasks waiting in the backlog.",
    )
    expect(title({ completed: 200, truncated: true }, false)).toBe("No open tasks for you")
  })

  it("claims nothing it does not know", () => {
    expect(emptyActiveCopy(totals({ active: 1, completed: 4 }), true)).toBeNull()
    expect(title({ completed: 200, truncated: true })).toBe("No open tasks")
    expect(emptyActiveCopy(totals({ backlog: 3, completed: 200, truncated: true }), true)?.description).not.toMatch(/\d/)
  })
})

describe("ProjectEmptyActive", () => {
  afterEach(cleanup)
  const setup = (data: unknown, error: Error | null = null) => {
    Object.assign(result, { data, error })
    const onShowView = vi.fn()
    const onCreate = vi.fn()
    render(
      <ProjectEmptyActive projectId={"p" as Id<"projects">} isAdmin onShowView={onShowView} onCreate={onCreate} fallback="fallback" />,
    )
    return { onShowView, onCreate }
  }

  it("the button opens the tab where the tasks are", () => {
    const { onShowView } = setup(totals({ completed: 19 }))
    fireEvent.click(screen.getByRole("button", { name: "Show all tasks" }))
    expect(onShowView).toHaveBeenCalledWith("all")
    cleanup()
    const second = setup(totals({ backlog: 2 }))
    fireEvent.click(screen.getByRole("button", { name: "Open backlog" }))
    expect(second.onShowView).toHaveBeenCalledWith("backlog")
  })

  it("offers a new task only when there are none", () => {
    const { onCreate } = setup(totals())
    fireEvent.click(screen.getByRole("button", { name: "New task" }))
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it("waits quietly while loading and falls back on an error", () => {
    setup(undefined)
    expect(screen.queryByText(/./)).toBeNull()
    cleanup()
    setup(undefined, new Error("Could not find public function"))
    expect(screen.getByText("fallback")).toBeTruthy()
  })
})
