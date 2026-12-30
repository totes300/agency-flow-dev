import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { TaskPeek } from "@/components/task-view/peek/task-peek"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"

/** What the server says, by function; undefined = still loading. */
const server: Record<string, unknown> = {}
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (ref: FunctionReference<"query">) => ({ data: server[getFunctionName(ref)] }),
}))
const timer = vi.hoisted(() => ({ on: null as string | null, elapsedMs: 0 }))
vi.mock("@/lib/hooks/use-timer", () => ({
  useTimerActions: () => ({ isRunningOn: (id: string) => id === timer.on }),
  useTimerTick: () => ({ elapsedMs: timer.elapsedMs }),
}))

const TODAY = "2026-12-30"
const NOW = new Date(`${TODAY}T12:00:00Z`)
const HOUR = 3_600_000

const status = (_id: string, category: string, kind: string) =>
  ({ _id, name: _id, category, color: "orange", icon: kind === "pie" ? { kind, fill: 0.5 } : { kind } }) as unknown as StatusRef
const statusById = new Map(
  [status("doing", "started", "pie"), status("next", "unstarted", "ring"), status("done", "completed", "check"), status("canceled", "canceled", "cross")].map((s) => [s._id, s]),
)
const row = (over: object = {}) =>
  ({
    task: { _id: "t1" },
    project: { _id: "p1", name: "Website care", code: "GRE", archived: false },
    client: { _id: "c1", name: "Greenly", color: "green" },
    workCategory: { _id: "w1", name: "Design" },
    ...over,
  }) as unknown as TaskRowModel

function open(kind: string, { isAdmin = true, of = row() }: { isAdmin?: boolean; of?: TaskRowModel } = {}) {
  render(
    <TaskPeek rowOf={(id: Id<"tasks">) => (id === of.task._id ? of : undefined)} ctx={{ today: TODAY, statusById, canEditBilling: isAdmin }}>
      <div data-task-id="t1"><button type="button" data-peek={kind}>here</button></div>
    </TaskPeek>,
  )
  fireEvent.pointerOver(screen.getByText("here"), { clientX: 5, clientY: 5 })
  act(() => void vi.advanceTimersByTime(500))
  return document.querySelector<HTMLElement>("[data-slot='peek-card']")
}
const lines = (card: HTMLElement | null) => [...(card?.querySelectorAll("li") ?? [])].map((li) => li.textContent)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  for (const key of Object.keys(server)) delete server[key]
  timer.on = null
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it.each(["subtasks", "comments", "time", "project"])("%s: no card while it loads, without access, or for a row that is gone", (kind) => {
  expect(open(kind)).toBeNull()
  expect(document.querySelector("[data-peeked]")).toBeNull()
  cleanup()
  for (const name of ["tasks/queries:subtasks", "comments:latestPreview", "timeEntries:taskPreview", "projects:hoverCard"]) server[name] = null
  expect(open(kind)).toBeNull()
  cleanup()
  expect(open(kind, { of: row({ task: { _id: "gone" } }) })).toBeNull()
})

describe("comments", () => {
  const comment = (_id: string, over: object = {}) => ({
    _id,
    createdAt: NOW.getTime() - 3 * HOUR,
    isUnread: false,
    author: { name: "Kata Szabó", imageUrl: null, isAgent: false },
    text: [{ text: `Text ${_id}`, isMention: false }],
    imageUrl: null,
    fileName: null,
    ...over,
  })

  it("shows the newest in full, and the older ones in a line each where you point", () => {
    server["comments:latestPreview"] = {
      total: 9,
      comments: [comment("a", { isUnread: true, text: [{ text: "@Bence", isMention: true }, { text: " look", isMention: false }] }), comment("b"), comment("c", { text: [], imageUrl: "x.png" }), comment("d", { author: null }), comment("e")],
    }
    const card = open("comments")
    expect(lines(card)).toEqual(["KSKata Szabó3h ago@Bence look"])
    expect(screen.getByText("@Bence").className).toContain("font-medium")
    fireEvent.pointerEnter(screen.getByText("8 earlier").parentElement!)
    expect(lines(card).slice(1)).toEqual(["KataText b3h ago", "KataPicture3h ago", "Former memberText d3h ago"])
    fireEvent.pointerLeave(screen.getByText("8 earlier").parentElement!)
    expect(lines(card)).toHaveLength(1)
  })

  it("a picture stands for itself, a file has its name, and somebody gone is a former member", () => {
    server["comments:latestPreview"] = {
      total: 2,
      comments: [comment("a", { isUnread: true, text: [], imageUrl: "x.png", fileName: "x.png" }), comment("b", { isUnread: true, text: [], fileName: "offer.pdf", author: null })],
    }
    const card = open("comments")
    expect(card?.querySelector("img")?.getAttribute("src")).toBe("x.png")
    expect(card?.textContent).not.toContain("x.png")
    expect(lines(card)[1]).toBe("FMFormer member3h agooffer.pdf")
    expect(card?.textContent).not.toContain("earlier")
  })

  it("no comments, no card", () => {
    server["comments:latestPreview"] = { total: 0, comments: [] }
    expect(open("comments")).toBeNull()
  })
})

describe("time", () => {
  const entry = (_id: string, date: string, minutes: number, note: string | null, category: string | null = "Design") => ({ _id, date, minutes, note, category })

  it("says what the time is made of, and never whose it is", () => {
    server["timeEntries:taskPreview"] = {
      minutes: 255,
      count: 3,
      entries: [entry("a", TODAY, 95, "Hero"), entry("b", "2026-12-29", 60, null), entry("c", "2026-12-20", 100, null, null)],
    }
    const card = open("time")
    expect(card?.querySelector("p")?.textContent).toBe("04:15tracked")
    expect(lines(card)).toEqual(["HeroToday01:35", "DesignYesterday01:00", "No noteDec 2001:40"])
  })

  it("the running timer is a row and part of the total", () => {
    server["timeEntries:taskPreview"] = { minutes: 60, count: 1, entries: [entry("a", "2026-12-29", 60, "Hero")] }
    timer.on = "t1"
    timer.elapsedMs = 12.9 * 60_000
    const card = open("time")
    expect(card?.querySelector("p")?.textContent).toBe("01:12tracked")
    expect(lines(card)).toEqual(["DesignNow00:12", "HeroYesterday01:00"])
  })

  it("a member's is their own", () => {
    server["timeEntries:taskPreview"] = { minutes: 60, count: 1, entries: [entry("a", TODAY, 60, "Hero")] }
    expect(open("time", { isAdmin: false })?.querySelector("p")?.textContent).toBe("01:00by you")
    cleanup()
    server["timeEntries:taskPreview"] = { minutes: 0, count: 0, entries: [] }
    expect(open("time", { isAdmin: false })).toBeNull()
  })
})

describe("project", () => {
  const project = (over: object = {}) => ({ billingType: "retainer", team: { names: ["Ádám Tóth", "Kata Szabó"], more: 1 }, activeTasks: 4, ...over })

  it("says the terms, what is left, what is active and who is on it", () => {
    server["projects:hoverCard"] = project({ hours: { kind: "budget", used: 450, budget: 600 } })
    const text = open("project")?.textContent
    expect(text).toContain("Website careGRE")
    expect(text).toContain("Greenly · Monthly retainer")
    expect(text).toContain("02:30 left")
    expect(text).toContain("07:30 used")
    expect(text).toContain("4 active")
    expect(text).toContain("Ádám, Kata +1")
  })

  it("over the budget it says by how much", () => {
    server["projects:hoverCard"] = project({ hours: { kind: "budget", used: 690, budget: 600 } })
    open("project")
    expect(screen.getByText("01:30").className).toContain("text-destructive")
    expect(screen.getByText("over", { exact: false })).toBeTruthy()
  })

  it("without a budget, by the month or in total", () => {
    server["projects:hoverCard"] = project({ billingType: "t_and_m", hours: { kind: "month", minutes: 1125, month: "2026-12" } })
    expect(open("project")?.textContent).toContain("18:45 in Dec")
    cleanup()
    server["projects:hoverCard"] = project({ billingType: "fixed", hours: { kind: "total", minutes: 90 } })
    expect(open("project")?.textContent).toContain("01:30 used")
  })

  it("a member sees no hours; an archived project says so; nobody on it leaves no gap", () => {
    server["projects:hoverCard"] = project({ billingType: "non_billable", team: { names: [], more: 0 } })
    const archived = row({ project: { _id: "p1", name: "Old", code: "OLD", archived: true } })
    expect(open("project", { isAdmin: false, of: archived })?.textContent).toBe("OldOLDGreenly · Non-billable · Archived4 active")
  })
})

it("sub-tasks: what is moving first, closed ones last", () => {
  const sub = (_id: string, statusId: string) => ({ _id, title: _id, statusId, statusCategory: statusById.get(statusId as Id<"statuses">)?.category })
  server["tasks/queries:subtasks"] = {
    rows: [sub("Closed", "done"), sub("Later", "next"), sub("Moving", "doing"), sub("New", "done")],
    truncated: false,
    perUser: { New: { hasUnseenChanges: false, unreadComments: 1 } },
  }
  const card = open("subtasks")
  expect(lines(card)).toEqual(["New", "Moving", "Later", "Closed"])
  expect([...card!.querySelectorAll("svg")].map((icon) => icon.getAttribute("aria-label"))).toEqual(["done", "doing", "next", "done"])
})
