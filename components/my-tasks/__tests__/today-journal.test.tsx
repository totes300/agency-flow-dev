import { createRef, useEffect, useMemo, useState } from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { TodayJournal, type TodayJournalHandle } from "@/components/my-tasks/today-journal"
import { buildTodaySections, type TodayListResult } from "@/components/my-tasks/today-model"
import { CHECK_DELAY_MS } from "@/components/my-tasks/use-checks"
import { undoLastStatusChange } from "@/components/task-view/use-set-status"
import { indexRefs, type TaskRowDTO, type WorkspaceRefs } from "@/components/task-view/row-model"
import { TooltipProvider } from "@/components/ui/tooltip"

// The drag library reads it while it loads, so it has to stand before the imports.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const clock = vi.hoisted(() => ({ elapsedMs: 0 }))

type Call = { name: string; args: Record<string, unknown> }
const calls: Call[] = []
/** What the server answers, by function; throw to refuse. */
let answer: (name: string) => unknown = () => ({})
let day: TodayListResult
/** The page's own setter, so what the store writes reaches the screen. */
const page: { set?: (next: TodayListResult) => void; openId: string | null } = { openId: null }
function show(next: TodayListResult) {
  day = next
  act(() => page.set?.(next))
}

const convex = {
  // The optimistic update lands on the list, and is rolled back when the server refuses.
  mutation: async (ref: never, args: Record<string, unknown>, options?: { optimisticUpdate?: (store: unknown) => void }) => {
    const name = getFunctionName(ref).split(":")[1]
    calls.push({ name, args })
    const before = day
    options?.optimisticUpdate?.({
      getAllQueries: () => [{ args: {}, value: day }],
      setQuery: (_ref: unknown, _args: unknown, value: TodayListResult) => show(value),
    })
    try {
      return await answer(name)
    } catch (err) {
      show(before)
      throw err
    }
  },
}
vi.mock("convex/react", () => ({
  useConvex: () => convex,
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => undefined,
}))
vi.mock("@/lib/hooks/use-timer", () => ({
  useTimerActions: () => ({ timerState: null, isRunningOn: () => false }),
  useTimerTick: () => ({ elapsedMs: clock.elapsedMs }),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), warning: vi.fn() }) }))

const TODAY = "2026-10-18"
const refs = {
  me: "me", orgTaskKey: "KON", labels: [], projects: [], clients: [], members: [{ _id: "adam", name: "Adam Smith" }], workCategories: [],
  statuses: [{ _id: "todo", name: "To do", category: "unstarted", isDefault: true, color: "gray", icon: { kind: "pie", fill: 0 } }],
} as unknown as WorkspaceRefs
const index = indexRefs(refs)

const row = (id: string, extra: Partial<TaskRowDTO> = {}) =>
  ({
    _id: id, title: id, statusId: "todo", statusCategory: "unstarted", dueDate: null, projectId: "p", clientId: null,
    assigneeIds: [], labelIds: [], parentTaskId: null, trackedMinutes: 0, archivedAt: null, ...extra,
  }) as TaskRowDTO

const START = {
  date: TODAY,
  rows: [row("Report"), row("Quote", { dueDate: "2026-10-16" }), row("Invoice"), row("Logo", { statusCategory: "completed" })],
  parents: [],
  today: [{ taskId: "Report", by: null }, { taskId: "Quote", by: "adam" }, { taskId: "Invoice", by: "adam" }],
  doneToday: ["Logo"],
  perUser: {},
  news: {
    Report: {
      headline: "3 updates", count: 5, more: false,
      events: [
        { id: "1", at: 0, who: "Dana", did: "commented", detail: "Shorter, please" },
        { id: "2", at: 0, who: "Dana", did: "commented", detail: "Looks good" },
        { id: "3", at: 0, who: "Mark", did: "moved it to Review", detail: null },
      ],
    },
  },
  summary: { done: 1, total: 4, trackedMinutes: 85 },
  hidden: 0,
  truncated: false,
} as unknown as TodayListResult

const onOpen = vi.fn()
const onClose = vi.fn()
const onFocusRow = vi.fn()
const journal = createRef<TodayJournalHandle>()

function Harness() {
  const [result, setResult] = useState(day)
  useEffect(() => {
    page.set = setResult
  }, [])
  const list = useMemo(() => {
    const sections = buildTodaySections(result, index)
    const ids = (rows: typeof sections.today) => rows.map((r) => r.task._id)
    return {
      result, failed: false, sections, rows: [...sections.today, ...sections.done],
      openIds: ids(sections.today), orderedIds: ids([...sections.today, ...sections.done]),
    }
  }, [result])
  return (
    <TooltipProvider>
      <TodayJournal
        ref={journal}
        list={list}
        index={index}
        today={TODAY}
        focusedId={null}
        openId={page.openId}
        onOpen={onOpen}
        onClose={onClose}
        onFocusRow={onFocusRow}
      />
    </TooltipProvider>
  )
}

const lines = () => screen.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))
const line = (title: string) => document.querySelector(`[data-task-id="${title}"] button[aria-label^="${title}"]:not([role])`)
const box = (title: string) => screen.getByRole("checkbox", { name: title })
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const names = () => calls.map((c) => c.name)
const summary = () => screen.getByRole("region").querySelector("p")
/** The page is turned away from, or back to. */
const setHidden = (hidden: boolean) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible")
  fireEvent(document, new Event("visibilitychange"))
}

describe("TodayJournal", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    calls.length = 0
    clock.elapsedMs = 0
    const answers: Record<string, unknown> = {
      checkOff: { changed: true, openSubtasks: 0, timer: null },
      takeOffToday: { taken: ["x"], laterDaysStay: false },
      undoTakeOffToday: { restored: 1 },
    }
    answer = (name) => answers[name] ?? {}
    day = START
    page.openId = null
    render(<Harness />)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it("lists the open tasks, then the done ones, each with who gave it and when it is due", () => {
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
    expect(box("Logo")).toBeChecked()
    expect(screen.getByRole("button", { name: "Quote, from Adam, due Oct 16, late" })).toBeInTheDocument()
    // One grey thing at most: a date comes before who gave it.
    expect(line("Quote")).toHaveTextContent(/^QuoteOct 16$/)
    expect(line("Invoice")).toHaveTextContent(/^Invoicefrom Adam$/)
  })

  it("news is one dot after the title; the words are in a card, which can mark them read", async () => {
    const dots = () => document.querySelectorAll("[data-slot=news-dot]")
    expect(dots()).toHaveLength(1)
    const title = screen.getByRole("button", { name: "Report, new: 3 updates" })
    expect(title).toContainElement(dots()[0] as HTMLElement)
    expect(screen.queryByText("Shorter, please")).toBeNull()

    fireEvent.pointerEnter(dots()[0], { pointerType: "mouse" })
    await settle()
    expect(screen.getAllByText("Dana")).toHaveLength(1)
    expect(screen.getByText("Shorter, please")).toBeInTheDocument()
    expect(screen.getByText("Looks good")).toBeInTheDocument()
    expect(screen.getByText("2 earlier")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }))
    await settle()
    expect(calls).toEqual([{ name: "markViewed", args: { taskId: "Report" } }])
    expect(dots()).toHaveLength(0)
    expect(screen.queryByText("Shorter, please")).toBeNull()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("the dot comes back when marking as read is refused, and a press on it opens the task", async () => {
    answer = () => {
      throw new Error("No")
    }
    const dot = () => document.querySelector("[data-slot=news-dot]")!
    fireEvent.pointerEnter(dot(), { pointerType: "mouse" })
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }))
    await settle()
    expect(toast.error).toHaveBeenCalled()
    fireEvent.click(dot())
    expect(onOpen).toHaveBeenCalledWith("Report")
  })

  it("a ticked row stays a moment, then goes to the top of the done ones and keeps the focus", async () => {
    box("Quote").focus()
    fireEvent.click(box("Quote"))
    expect(box("Quote")).toBeChecked()
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
    expect(summary()).toHaveTextContent("2 of 4 done")
    expect(calls).toEqual([])
    await settle(CHECK_DELAY_MS)
    expect(names()).toEqual(["checkOff"])
    expect(lines()).toEqual(["Report", "Invoice", "Quote", "Logo"])
    expect(box("Quote")).toHaveFocus()
  })

  it("a second press before it moves takes the tick back and writes nothing", async () => {
    fireEvent.click(box("Quote"))
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS * 2)
    expect(box("Quote")).not.toBeChecked()
    expect(calls).toEqual([])
  })

  it("unticked, it goes back to where it was", async () => {
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    fireEvent.click(box("Quote"))
    await settle()
    expect(names()).toEqual(["checkOff", "uncheck"])
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
  })

  it("unticked without a known place, it stays where it is until the server answers", async () => {
    let done!: () => void
    answer = () => new Promise<object>((resolve) => (done = () => resolve({})))
    fireEvent.click(box("Logo"))
    await settle()
    expect(names()).toEqual(["uncheck"])
    expect(box("Logo")).not.toBeChecked()
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
    expect(summary()).toHaveTextContent("0 of 4 done")
    // Pressing it meanwhile writes nothing more.
    fireEvent.click(box("Logo"))
    done()
    await settle(CHECK_DELAY_MS)
    expect(names()).toEqual(["uncheck"])
  })

  it("Z takes back the last tick, by the mouse or with D, to its place and without a toast", async () => {
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    fireEvent.keyDown(document.body, { key: "d" })
    act(() => journal.current?.checkOff("Report" as Id<"tasks">))
    await settle()
    expect(lines()).toEqual(["Invoice", "Report", "Quote", "Logo"])
    act(undoLastStatusChange)
    await settle()
    expect(calls.at(-1)).toEqual({ name: "uncheck", args: { taskId: "Report", today: TODAY } })
    expect(lines()).toEqual(["Report", "Invoice", "Quote", "Logo"])
    expect(onFocusRow).toHaveBeenLastCalledWith("Report")
    expect(toast).not.toHaveBeenCalled()
    // Only the last one.
    act(undoLastStatusChange)
    expect(names().filter((n) => n === "uncheck")).toHaveLength(1)
  })

  it("Z before the row has moved only takes the tick back, and does nothing once the list is gone", async () => {
    fireEvent.click(box("Quote"))
    act(undoLastStatusChange)
    await settle(CHECK_DELAY_MS)
    expect(calls).toEqual([])
    fireEvent.click(box("Quote"))
    cleanup()
    undoLastStatusChange()
    expect(names()).toEqual(["checkOff"])
  })

  it("ticked, unticked and ticked again, the answer to the first tick does not take the last one off", async () => {
    const waiting: (() => void)[] = []
    answer = () => new Promise<object>((resolve) => waiting.push(() => resolve({ changed: true, openSubtasks: 0, timer: null })))
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    fireEvent.click(box("Quote"))
    await settle()
    fireEvent.click(box("Quote"))
    waiting[0]()
    await settle()
    expect(box("Quote")).toBeChecked()
    await settle(CHECK_DELAY_MS)
    expect(names()).toEqual(["checkOff", "uncheck", "checkOff"])
  })

  it("a refused tick comes back open, and says why", async () => {
    answer = () => {
      throw new Error("No")
    }
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
    expect(box("Quote")).not.toBeChecked()
    expect(toast.error).toHaveBeenCalled()
    // Nothing happened, so Z has nothing to take back.
    act(undoLastStatusChange)
    await settle()
    expect(names()).toEqual(["checkOff"])
  })

  it("leaving the page writes a tick that is still waiting", () => {
    fireEvent.click(box("Quote"))
    cleanup()
    expect(names()).toEqual(["checkOff"])
  })

  it.each([
    ["turned away from", () => setHidden(true)],
    ["closed", () => fireEvent(window, new Event("beforeunload"))],
  ])("a tick still waiting is written when the page is %s", (_, leave) => {
    fireEvent.click(box("Quote"))
    leave()
    expect(names()).toEqual(["checkOff"])
  })

  it("the summary counts the running timer, and only the done ones are read out", () => {
    // As it is seen: the rolling digits are read out from a copy of their own.
    const seen = () => {
      const copy = summary()!.cloneNode(true) as HTMLElement
      copy.querySelectorAll(".sr-only").forEach((el) => el.remove())
      return copy.textContent
    }
    expect(seen()).toBe("1 of 4 done · 1h 25m tracked")
    clock.elapsedMs = 5 * 60_000
    show({ ...day })
    expect(seen()).toBe("1 of 4 done · 1h 30m tracked")
    expect(document.querySelector("[aria-live]")).not.toHaveTextContent("tracked")
  })

  it("tells what the list can't show: the timer's time and open steps", async () => {
    answer = () => ({ changed: true, openSubtasks: 2, timer: { state: "saved", entryId: "e", minutes: 25, stale: false } })
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    expect(toast.info).toHaveBeenCalledWith('25m saved on "Quote" · 2 sub-tasks still open')
  })

  it("warns about a forgotten timer that was saved", async () => {
    answer = () => ({ changed: true, openSubtasks: 0, timer: { state: "saved", entryId: "e", minutes: 610, stale: true } })
    fireEvent.click(box("Quote"))
    await settle(CHECK_DELAY_MS)
    expect(toast.warning).toHaveBeenCalledWith('10h 10m saved on "Quote"', { description: expect.stringContaining("Forgotten timer?") })
    expect(toast.info).not.toHaveBeenCalled()
  })

  it("D checks off at once and moves the keyboard to the next task", async () => {
    fireEvent.keyDown(document.body, { key: "d" })
    act(() => journal.current?.checkOff("Quote" as Id<"tasks">))
    await settle()
    expect(lines()).toEqual(["Report", "Invoice", "Quote", "Logo"])
    expect(onFocusRow).toHaveBeenCalledWith("Invoice")
  })

  it("moves a task with the keyboard and says where it is", async () => {
    act(() => journal.current?.move("Quote" as Id<"tasks">, -1))
    await settle()
    expect(calls).toEqual([{ name: "reorderToday", args: { taskIds: ["Quote", "Report", "Invoice"], today: TODAY } }])
    expect(lines()).toEqual(["Quote", "Report", "Invoice", "Logo"])
    expect(screen.getByRole("status")).toHaveTextContent("Moved to 1 of 3")
    act(() => journal.current?.move("Invoice" as Id<"tasks">, 1))
    expect(calls).toHaveLength(1)
  })

  it("Take off Today takes the task off, and Undo puts it back in its place", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Take Quote off Today" }))
    await settle()
    expect(lines()).toEqual(["Report", "Invoice", "Logo"])
    const [message, options] = vi.mocked(toast).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    expect(message).toBe("Off your Today")
    act(() => options.action.onClick())
    await settle()
    expect(calls.at(-1)).toEqual({ name: "undoTakeOffToday", args: { userId: "me", taken: ["x"] } })
    expect(lines()).toEqual(["Report", "Quote", "Invoice", "Logo"])
  })

  it("Take off Today closes the task when it is the open one", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Take Quote off Today" }))
    await settle()
    expect(onClose).not.toHaveBeenCalled()
    cleanup()
    page.openId = "Report"
    render(<Harness />)
    fireEvent.click(screen.getByRole("button", { name: "Take Report off Today" }))
    await settle()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("Take off Today from the keyboard hands the focus to the task that takes the place", async () => {
    const button = screen.getByRole("button", { name: "Take Quote off Today" })
    button.focus()
    fireEvent.keyDown(button, { key: "Enter" })
    fireEvent.click(button)
    await settle()
    expect(names()).toEqual(["takeOffToday"])
    expect(onFocusRow).toHaveBeenLastCalledWith("Invoice")
  })

  it("says so when Undo finds the plan changed and puts nothing back", async () => {
    fireEvent.click(screen.getByRole("button", { name: "Take Quote off Today" }))
    await settle()
    answer = () => ({ restored: 0 })
    const [, options] = vi.mocked(toast).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    act(() => options.action.onClick())
    await settle()
    expect(toast.info).toHaveBeenCalledWith("Nothing to put back", expect.anything())
  })

  it("a new task stands at the end of the open ones before the server answers", async () => {
    const line = screen.getByRole("combobox")
    fireEvent.change(line, { target: { value: "Call Dana" } })
    fireEvent.keyDown(line, { key: "Enter" })
    await settle()
    expect(calls).toEqual([{ name: "createOnToday", args: { title: "Call Dana", today: TODAY } }])
    expect(within(screen.getByRole("region")).getByText("Call Dana")).toBeInTheDocument()
    expect([...document.querySelectorAll("[data-task-id]")].map((l) => l.getAttribute("data-task-id"))[3]).toMatch(/^draft:/)
  })
})
