import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { DailyNotesPanel } from "../daily-notes-panel"

// TipTap needs a real browser; the page around it is what is tested here.
vi.mock("../daily-notes-editor", () => ({
  DailyNotesEditor: ({ content }: { content: string | null }) => (
    <div data-testid="mock-editor">{content ? "has-content" : "empty"}</div>
  ),
}))

/** A Saturday. */
const TODAY = "2026-04-04"
const onDateChange = vi.fn()

const props = {
  today: TODAY,
  date: TODAY,
  written: new Set<string>(),
  content: null,
  saveStatus: "idle" as const,
  onContentChange: vi.fn(),
  onDateChange,
}

const days = () => within(screen.getByRole("group", { name: "Day" })).getAllByRole("button")
const day = (name: RegExp) => screen.getByRole("button", { name })

beforeEach(() => onDateChange.mockClear())
afterEach(cleanup)

describe("DailyNotesPanel", () => {
  it("shows the week of the day, Monday first, with the day pressed", () => {
    render(<DailyNotesPanel {...props} />)
    expect(days().map((b) => b.textContent)).toEqual(["Mon30", "Tue31", "Wed1", "Thu2", "Fri3", "Sat4", "Sun5"])
    expect(day(/April 4/)).toHaveAttribute("aria-pressed", "true")
    expect(day(/April 4/)).toHaveAttribute("aria-current", "date")
  })

  it("tells which days were written on", () => {
    render(<DailyNotesPanel {...props} written={new Set(["2026-04-01"])} />)
    expect(screen.getAllByRole("button", { name: /has notes/ })).toEqual([day(/April 1,/)])
  })

  it("turns to a day of the week, and to no day after today", () => {
    render(<DailyNotesPanel {...props} />)
    fireEvent.click(day(/April 1,/))
    expect(onDateChange).toHaveBeenCalledExactlyOnceWith("2026-04-01")
    expect(day(/April 5/)).toBeDisabled()
    expect(day(/Next week/)).toBeDisabled()
  })

  it("turns a week with the arrows, the next one never past today", () => {
    const { rerender } = render(<DailyNotesPanel {...props} />)
    fireEvent.click(day(/Previous week/))
    expect(onDateChange).toHaveBeenLastCalledWith("2026-03-28")
    rerender(<DailyNotesPanel {...props} date="2026-03-29" />)
    fireEvent.click(day(/Next week/))
    expect(onDateChange).toHaveBeenLastCalledWith(TODAY)
  })

  it("turns a day with the keys and takes the focus along into another week", () => {
    const { rerender } = render(<DailyNotesPanel {...props} date="2026-03-30" />)
    fireEvent.keyDown(day(/March 30/), { key: "ArrowLeft" })
    expect(onDateChange).toHaveBeenLastCalledWith("2026-03-29")
    rerender(<DailyNotesPanel {...props} date="2026-03-29" />)
    expect(day(/March 29/)).toHaveFocus()
  })

  it("does not go past today with the keys", () => {
    render(<DailyNotesPanel {...props} />)
    fireEvent.keyDown(day(/April 4/), { key: "ArrowRight" })
    expect(onDateChange).not.toHaveBeenCalled()
  })

  it("names an earlier day and leads back to today; today needs no name", () => {
    const { rerender } = render(<DailyNotesPanel {...props} />)
    expect(screen.queryByRole("heading")).toBeNull()
    rerender(<DailyNotesPanel {...props} date="2026-04-01" />)
    expect(screen.getByRole("heading")).toHaveTextContent("Wednesday, April 1, 2026")
    fireEvent.click(screen.getByRole("button", { name: "Today" }))
    expect(onDateChange).toHaveBeenLastCalledWith(TODAY)
  })

  it("says whose notes they are when they are somebody else's", () => {
    render(<DailyNotesPanel {...props} ownerName="Dana" />)
    expect(screen.getByRole("heading")).toHaveTextContent("Dana")
  })

  it("lets nothing be written before the notes are here", () => {
    const { rerender } = render(<DailyNotesPanel {...props} isLoading />)
    expect(screen.queryByTestId("mock-editor")).toBeNull()
    rerender(<DailyNotesPanel {...props} content="{}" />)
    expect(screen.getByTestId("mock-editor")).toHaveTextContent("has-content")
  })

  it.each([
    ["saving", "Saving…"],
    ["saved", "Saved"],
    ["error", "Failed to save"],
  ] as const)("says it when it is %s", (saveStatus, text) => {
    render(<DailyNotesPanel {...props} saveStatus={saveStatus} />)
    expect(screen.getByRole("status")).toHaveTextContent(text)
  })
})
