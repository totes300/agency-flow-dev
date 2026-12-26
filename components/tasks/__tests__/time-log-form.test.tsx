import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TimeLogForm } from "@/components/tasks/time-log-form"
import { TooltipProvider } from "@/components/ui/tooltip"

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const createEntry = vi.fn()
const DATA: Record<string, unknown> = {
  "users:current": { _id: "me", name: "Anna" },
  "orgMembers:listOrgMembers": [{ _id: "me", name: "Anna" }],
  "workCategories:list": [{ _id: "dev", name: "Dev", color: "blue" }],
  "tasks:getWorkCategoryId": "dev",
}
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) => DATA[getFunctionName(ref)],
  useMutation: () => createEntry,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@clerk/nextjs", () => ({ useOrganization: () => ({ membership: { role: "org:member" } }) }))
vi.mock("@/lib/hooks/use-org-timezone", () => ({ useOrgTimezone: () => ({ timezone: "Europe/Budapest", isReady: true }) }))
vi.mock("@/lib/hooks/use-timer", () => ({ useTimerActions: () => ({ timerState: null, isRunningOn: () => false }) }))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

const NOW = Date.parse("2026-12-26T12:46:00Z") // 13:46 in Budapest

describe("TimeLogForm", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] })
    createEntry.mockReset().mockResolvedValue("e")
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  const setup = () => {
    const onSaved = vi.fn()
    render(
      <TooltipProvider>
        <TimeLogForm taskId={"t" as never} isBillable onSaved={onSaved} />
      </TooltipProvider>,
    )
    const line = screen.getByRole("textbox", { name: "Time and note" })
    return { line, onSaved, type: (value: string) => fireEvent.change(line, { target: { value } }) }
  }

  it("saves the time and the note from one line on Enter", async () => {
    const { line, type, onSaved } = setup()
    type("1h 30m header fixes")
    expect(screen.getByRole("button", { name: "Time of day: 12:16–13:46" })).toBeVisible()
    await act(async () => fireEvent.keyDown(line, { key: "Enter" }))
    // The category is only shown: nobody picked one, so the server decides.
    expect(createEntry).toHaveBeenCalledWith({
      taskId: "t",
      durationMinutes: 90,
      startedAt: NOW - 90 * 60_000,
      note: "header fixes",
      isBillable: true,
      date: "2026-12-26",
    })
    expect(onSaved).toHaveBeenCalled()
    expect(line).toHaveValue("")
  })

  it.each([
    ["header fixes", /Start with the time/],
    ["30h header", /24 hours at most/],
  ])("does not save %j and says why", async (text, message) => {
    const { line, type } = setup()
    type(text)
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    await act(async () => fireEvent.keyDown(line, { key: "Enter" }))
    expect(createEntry).not.toHaveBeenCalled()
  })

  it("a quick duration replaces the time and keeps the note", () => {
    const { line, type } = setup()
    type("header fixes")
    fireEvent.click(screen.getByRole("button", { name: "1h" }))
    expect(line).toHaveValue("1h header fixes")
    fireEvent.click(screen.getByRole("button", { name: "2h" }))
    expect(line).toHaveValue("2h header fixes")
    expect(line).toHaveFocus()
  })

  it("keeps the line when saving fails", async () => {
    createEntry.mockRejectedValue(new Error("No rate"))
    const { line, type, onSaved } = setup()
    type("45m call")
    await act(async () => fireEvent.keyDown(line, { key: "Enter" }))
    expect(line).toHaveValue("45m call")
    expect(onSaved).not.toHaveBeenCalled()
  })
})
