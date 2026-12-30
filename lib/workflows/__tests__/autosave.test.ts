import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createAutosave, type SaveState } from "@/lib/workflows/autosave"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function setup(save: (value: string) => Promise<unknown>) {
  const states: SaveState["status"][] = []
  return { autosave: createAutosave(save, (state) => states.push(state.status)), states }
}

it("saves the newest value once, after a pause", async () => {
  const save = vi.fn(async () => {})
  const { autosave, states } = setup(save)
  autosave.put("a")
  autosave.put("ab")
  expect(save).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(save.mock.calls).toEqual([["ab"]])
  expect(states.at(-1)).toBe("saved")
})

it("saves what came during a save after it, never two at once", async () => {
  const answers: (() => void)[] = []
  const save = vi.fn(() => new Promise<void>((resolve) => answers.push(resolve)))
  const { autosave, states } = setup(save)
  autosave.put("a")
  const flushed = autosave.flush()
  autosave.put("b")
  await vi.advanceTimersByTimeAsync(5000)
  expect(save).toHaveBeenCalledTimes(1)
  answers[0]()
  await vi.advanceTimersByTimeAsync(0)
  expect(save.mock.calls).toEqual([["a"], ["b"]])
  expect(states.at(-1)).toBe("saving")
  answers[1]()
  expect(await flushed).toBe(true)
  expect(states.at(-1)).toBe("saved")
})

it("keeps a value that failed, and tries again on flush", async () => {
  const save = vi.fn(async () => {}).mockRejectedValueOnce(new Error("no"))
  const { autosave, states } = setup(save)
  autosave.put("a")
  expect(await autosave.flush()).toBe(false)
  expect(states.at(-1)).toBe("failed")
  expect(await autosave.flush()).toBe(true)
  expect(save.mock.calls).toEqual([["a"], ["a"]])
})

it("goes on with a newer value when the older one failed", async () => {
  let refuse: (reason: Error) => void = () => {}
  const save = vi.fn((value: string) => (value === "a" ? new Promise<void>((_, reject) => (refuse = reject)) : Promise.resolve()))
  const { autosave } = setup(save)
  autosave.put("a")
  const flushed = autosave.flush()
  autosave.put("b")
  refuse(new Error("no"))
  expect(await flushed).toBe(true)
  expect(save.mock.calls).toEqual([["a"], ["b"]])
})

it("calls save before flush returns, and nothing after drop", async () => {
  const save = vi.fn(async () => {})
  const { autosave } = setup(save)
  autosave.put("a")
  void autosave.flush()
  expect(save).toHaveBeenCalledTimes(1)
  await vi.runAllTimersAsync()
  autosave.put("b")
  autosave.drop()
  await vi.runAllTimersAsync()
  expect(await autosave.flush()).toBe(true)
  expect(save).toHaveBeenCalledTimes(1)
})
