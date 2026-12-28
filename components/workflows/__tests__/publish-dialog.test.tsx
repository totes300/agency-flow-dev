import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { PublishDialog } from "@/components/workflows/publish-dialog"
import type { Workflow } from "@/components/workflows/use-draft"
import { EMPTY_DEFINITION, type Trigger } from "@/convex/workflows/model"

const { publish, toastError } = vi.hoisted(() => ({ publish: vi.fn(), toastError: vi.fn() }))
vi.mock("convex/react", () => ({ useMutation: () => publish }))
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }))

const trigger: Trigger = { type: "task.created", scope: { join: "all", items: [] }, subtasks: false, repeat: { mode: "every" } }
const workflow: Workflow = {
  _id: "w1" as Id<"workflows">,
  name: "New task",
  enabled: false,
  owner: { id: "u1" as Id<"users">, name: "Ada", imageUrl: null },
  draft: EMPTY_DEFINITION,
  revision: 4,
  problems: [],
  hasChanges: true,
  live: null,
}
const open = (flush: () => Promise<number | null>) => {
  const onClose = vi.fn()
  render(<PublishDialog workflow={workflow} trigger={trigger} words="" name="New task" onRename={vi.fn()} flush={flush} onClose={onClose} />)
  fireEvent.click(screen.getByRole("button", { name: "Turn it on" }))
  return onClose
}

beforeEach(() => {
  publish.mockReset().mockResolvedValue(null)
  toastError.mockReset()
})

describe("PublishDialog", () => {
  it("publishes the revision that the last save ended on", async () => {
    const onClose = open(async () => 7)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(publish).toHaveBeenCalledWith({ id: "w1", revision: 7, includeExisting: false })
  })

  it("publishes nothing when that save fails", async () => {
    const onClose = open(async () => null)
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(publish).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
