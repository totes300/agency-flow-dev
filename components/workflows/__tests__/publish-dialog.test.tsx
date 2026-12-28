import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { PublishDialog } from "@/components/workflows/publish-dialog"
import type { Workflow } from "@/components/workflows/use-draft"
import { EMPTY_DEFINITION, type Trigger } from "@/convex/workflows/model"

const { publish, toastError, server } = vi.hoisted(() => ({ publish: vi.fn(), toastError: vi.fn(), server: { overlaps: [] as string[] } }))
vi.mock("convex/react", () => ({ useMutation: () => publish }))
vi.mock("@/lib/hooks/use-optional-query", () => ({ useOptionalQuery: () => ({ data: server.overlaps, error: null }) }))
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
const view = (saved: Promise<number | null>, revision = 4, onClose = vi.fn()) => (
  <PublishDialog workflow={{ ...workflow, revision }} toPublish={{ trigger, words: "What they read", saved }} name="New task" onRename={vi.fn()} flush={async () => revision} onClose={onClose} />
)
const turnOn = () => screen.getByRole<HTMLButtonElement>("button", { name: "Turn it on" })

beforeEach(() => {
  publish.mockReset().mockResolvedValue(null)
  toastError.mockReset()
  server.overlaps = []
})
afterEach(cleanup)

describe("PublishDialog", () => {
  it("publishes the revision that was on the screen when it opened", async () => {
    const onClose = vi.fn()
    render(view(Promise.resolve(7), 7, onClose))
    await waitFor(() => expect(turnOn().disabled).toBe(false))
    fireEvent.click(turnOn())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(publish).toHaveBeenCalledWith({ id: "w1", revision: 7, includeExisting: false })
  })

  it("does not publish what somebody else wrote while it was open", async () => {
    const saved = Promise.resolve(7)
    const onClose = vi.fn()
    const { rerender } = render(view(saved, 7, onClose))
    await waitFor(() => expect(turnOn().disabled).toBe(false))
    rerender(view(saved, 8, onClose))
    expect(screen.getByRole("alert").textContent).toContain("Somebody changed this workflow")
    expect(turnOn().disabled).toBe(true)
    expect(screen.getByText("What they read")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Look at it" }))
    expect(onClose).toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  it("asks for the old revision when the change comes during the click, so the server refuses", async () => {
    publish.mockRejectedValue(new Error("changed somewhere else"))
    const saved = Promise.resolve(7)
    render(view(saved, 7))
    await waitFor(() => expect(turnOn().disabled).toBe(false))
    fireEvent.click(turnOn())
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("changed somewhere else"))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ revision: 7 }))
  })

  it("publishes nothing when the last changes could not be saved", async () => {
    render(view(Promise.resolve(null)))
    expect((await screen.findByRole("alert")).textContent).toContain("not saved")
    expect(turnOn().disabled).toBe(true)
  })

  it("warns, but does not stop, when another workflow emails the client too", async () => {
    server.overlaps = ["Task done", "Goodbye"]
    render(view(Promise.resolve(4)))
    expect(screen.getByRole("alert").textContent).toContain("“Task done” and “Goodbye” already email the client")
    await waitFor(() => expect(turnOn().disabled).toBe(false))
  })
})
