// Which view a project's Tasks tab opens on, and what is shown until that is known.

import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { useViewState } from "@/components/task-view/use-view-state"

const mock = vi.hoisted(() => ({ search: "", pageTasks: undefined as boolean | Error | undefined, push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mock.search),
  useRouter: () => ({ push: mock.push, replace: vi.fn() }),
  usePathname: () => "/projects/p1",
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  useQueries: (queries: Record<string, unknown>) => ({
    saved: { views: [], customizedDefaults: [], canManageWorkspace: false },
    ...("pageTasks" in queries ? { pageTasks: mock.pageTasks } : {}),
  }),
}))

const state = (search: string, pageTasks: boolean | Error | undefined) => {
  mock.search = search
  mock.pageTasks = pageTasks
  return renderHook(() => useViewState("project", undefined, "p1" as Id<"projects">)).result.current
}
beforeEach(() => mock.push.mockClear())

describe("By page", () => {
  it("is the first view and the default once there are page tasks", () => {
    const view = state("tab=tasks", true)
    expect(view.options.map((o) => o.key)).toEqual(["by-page", "active", "backlog", "all"])
    expect(view.view.key).toBe("by-page")
    expect(view.ready).toBe(true)
  })

  it("is not there without page tasks, and a link to it falls back", () => {
    const view = state("tab=tasks&view=by-page", false)
    expect(view.options.map((o) => o.key)).toEqual(["active", "backlog", "all"])
    expect(view.view.key).toBe("active")
    expect(state("", new Error("no such function")).view.key).toBe("active")
  })

  it("shows no other view while it is not known, unless the link names one", () => {
    expect(state("tab=tasks", undefined)).toMatchObject({ pending: true, ready: false })
    expect(state("tab=tasks&view=by-page", undefined).pending).toBe(true)
    expect(state("tab=tasks&view=backlog", undefined)).toMatchObject({ pending: false, ready: true })
  })

  it("names Active in the URL, now that it is not the default", () => {
    state("tab=tasks", true).setView("active")
    expect(mock.push).toHaveBeenLastCalledWith("/projects/p1?tab=tasks&view=active", { scroll: false })
    state("tab=tasks&view=active", true).setView("by-page")
    expect(mock.push).toHaveBeenLastCalledWith("/projects/p1?tab=tasks", { scroll: false })
  })
})
