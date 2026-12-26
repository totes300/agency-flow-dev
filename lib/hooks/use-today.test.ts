import { useState } from "react"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDailyNotes } from "@/lib/hooks/use-daily-notes"
import { useToday } from "@/lib/hooks/use-today"

const at = (day: number, hour: number, minute = 0) => new Date(2026, 9, day, hour, minute)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(at(18, 23, 50))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("useToday", () => {
  it("turns at midnight, every night", () => {
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe("2026-10-18")
    act(() => vi.advanceTimersByTime(10 * 60_000))
    expect(result.current).toBe("2026-10-19")
    act(() => vi.advanceTimersByTime(24 * 3_600_000))
    expect(result.current).toBe("2026-10-20")
  })

  it.each([
    ["shown again", () => document.dispatchEvent(new Event("visibilitychange"))],
    ["focused again", () => window.dispatchEvent(new Event("focus"))],
  ])("catches up when the page is %s after a night asleep", (_, comeBack) => {
    const { result } = renderHook(() => useToday())
    // The clock moved on and no timer fired.
    vi.setSystemTime(at(19, 8))
    act(comeBack)
    expect(result.current).toBe("2026-10-19")
  })
})

describe("useDailyNotes over midnight", () => {
  const upsertNote = vi.fn(async (): Promise<unknown> => undefined)
  const setup = () =>
    renderHook(() => {
      const [earlier, setEarlier] = useState<string | null>(null)
      return useDailyNotes({ noteTargetUserId: "me" as never, earlier, setEarlier, upsertNote })
    })
  const midnight = () => act(() => vi.advanceTimersByTimeAsync(10 * 60_000))
  beforeEach(() => upsertNote.mockClear())

  it("today's note becomes the new day's, an earlier one stays open", async () => {
    const { result } = setup()
    await midnight()
    expect(result.current.noteDate).toBe("2026-10-19")
    act(() => result.current.setNoteDate("2026-10-17"))
    act(() => vi.advanceTimersByTime(24 * 3_600_000))
    expect(result.current.noteDate).toBe("2026-10-17")
  })

  it("the last words are saved on the day they were written on", async () => {
    vi.setSystemTime(new Date(2026, 9, 18, 23, 59, 59, 800))
    const { result } = setup()
    act(() => result.current.handleNoteChange("late"))
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(result.current.noteDate).toBe("2026-10-19")
    expect(upsertNote).toHaveBeenCalledExactlyOnceWith({ userId: "me", date: "2026-10-18", content: "late" })
    act(() => result.current.handleNoteChange("new day"))
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(upsertNote).toHaveBeenLastCalledWith({ userId: "me", date: "2026-10-19", content: "new day" })
    expect(upsertNote).toHaveBeenCalledTimes(2)
  })

  it("text whose save failed stays with its day, and is sent again when that day is opened", async () => {
    const { result } = setup()
    upsertNote.mockRejectedValueOnce(new Error("too long"))
    act(() => result.current.handleNoteChange("kept"))
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(result.current).toMatchObject({ saveStatus: "error", unsaved: "kept" })

    act(() => result.current.setNoteDate("2026-10-17"))
    expect(result.current).toMatchObject({ saveStatus: "idle", unsaved: null })
    await act(async () => result.current.setNoteDate("2026-10-18"))
    expect(upsertNote).toHaveBeenLastCalledWith({ userId: "me", date: "2026-10-18", content: "kept" })
    expect(result.current).toMatchObject({ saveStatus: "saved", unsaved: null })
  })

  it("closing the tab sends what was just typed, once", async () => {
    const { result, unmount } = setup()
    act(() => result.current.handleNoteChange("last words"))
    act(() => void window.dispatchEvent(new Event("pagehide")))
    unmount()
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(upsertNote).toHaveBeenCalledExactlyOnceWith({ userId: "me", date: "2026-10-18", content: "last words" })
  })
})
