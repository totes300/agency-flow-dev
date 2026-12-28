import { describe, expect, it, vi } from "vitest"
import { createAllPageTasks } from "../create-page-tasks"

describe("createAllPageTasks", () => {
  it("asks until none remain, with the jobs in the first call only", async () => {
    const answers = [{ created: Array(25), remaining: 7 }, { created: Array(7), remaining: 0 }]
    const create = vi.fn(async () => answers.shift()!)
    const progress = vi.fn()
    expect(await createAllPageTasks(create, ["jobs"], progress)).toBe(32)
    expect(create.mock.calls).toEqual([[["jobs"]], [undefined]])
    expect(progress.mock.calls).toEqual([[25], [32]])
  })

  it("stops when a call makes nothing", async () => {
    const create = vi.fn(async () => ({ created: [], remaining: 3 }))
    expect(await createAllPageTasks(create, [], () => {})).toBe(0)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it("passes a failure on", async () => {
    await expect(createAllPageTasks(async () => Promise.reject(new Error("no")), [], () => {})).rejects.toThrow("no")
  })
})
