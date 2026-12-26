import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"
import { createSubtasks } from "@/components/task-view/create-subtasks"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

describe("createSubtasks", () => {
  beforeEach(() => vi.clearAllMocks())

  it("creates the rest of a pasted list when some fail, and tries only those again", async () => {
    const create = vi.fn(async (title: string) => {
      if (title === "Two" || title === "Four") throw new Error("Refused")
    })
    await createSubtasks(create, ["One", "Two", "Three", "Four"])
    expect(create.mock.calls.map(([title]) => title)).toEqual(["One", "Two", "Three", "Four"])
    const [title, options] = vi.mocked(toast.error).mock.lastCall as unknown as [
      string,
      { description: string; action: { onClick: () => void } },
    ]
    expect(title).toBe("2 of 4 sub-tasks were not created")
    expect(options.description).toBe("Refused · Two, Four")

    create.mockClear()
    create.mockResolvedValue(undefined)
    options.action.onClick()
    expect(create.mock.calls.map(([title]) => title)).toEqual(["Two", "Four"])
  })

  it("names a single failure and is quiet when all went well", async () => {
    await createSubtasks(async () => {}, ["One"])
    expect(toast.error).not.toHaveBeenCalled()
    await createSubtasks(() => Promise.reject(new Error("Refused")), ["One"])
    expect(toast.error).toHaveBeenCalledWith("“One” was not created", expect.objectContaining({ description: "Refused" }))
  })
})
