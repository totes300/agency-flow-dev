import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { WorkflowSwitch } from "@/components/workflows/workflow-switch"

const { count, setEnabled } = vi.hoisted(() => ({ count: vi.fn(), setEnabled: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: count }),
  useMutation: () => ({ withOptimisticUpdate: () => setEnabled }),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const show = (enabled: boolean) => {
  render(<WorkflowSwitch id={"w1" as Id<"workflows">} name="Client hears" enabled={enabled} aria-label="Workflow is on" />)
  fireEvent.click(screen.getByRole("switch"))
}
beforeEach(() => {
  count.mockReset().mockResolvedValue(0)
  setEnabled.mockReset().mockResolvedValue(null)
})
afterEach(cleanup)

describe("WorkflowSwitch", () => {
  it("turns off at once when no email waits", async () => {
    show(true)
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith({ id: "w1", enabled: false }))
  })

  it("says how many emails wait, and turns off only after a yes", async () => {
    count.mockResolvedValue(3)
    show(true)
    expect((await screen.findByRole("alertdialog")).textContent).toContain("3 emails wait for an OK. None of them can be sent while the workflow is off.")
    expect(setEnabled).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Turn it off" }))
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith({ id: "w1", enabled: false }))
  })

  it("asks nothing when it is turned on", async () => {
    show(false)
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith({ id: "w1", enabled: true }))
    expect(count).not.toHaveBeenCalled()
  })
})
