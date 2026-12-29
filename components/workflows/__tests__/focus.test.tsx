import { useState, type ReactNode } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { EMPTY_DEFINITION, type Conditions } from "@/convex/workflows/model"
import { EditorContext, type EditorContextValue } from "@/components/workflows/editor-context"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ConditionsField } from "@/components/workflows/fields/conditions-field"
import { RequestAddress } from "@/components/workflows/fields/request-address"
import type { TriggerOf } from "@/components/workflows/kinds"
import { clock } from "@/components/workflows/triggers/clock"
import { stepLabel } from "@/components/workflows/steps/catalog"
import { namesOf, type WorkspaceRefs } from "@/lib/workflows/names"

const makeAddress = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({ useAction: () => makeAddress }))
vi.mock("@/lib/hooks/use-org-timezone", () => ({ useOrgTimezone: () => ({ timezone: "Europe/Budapest", isReady: true }) }))
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const refs: WorkspaceRefs = { me: "u1" as Id<"users">, orgTaskKey: null, workCategories: [], members: [], projects: [], clients: [], statuses: [], labels: [] }
const inEditor = (children: ReactNode, request: EditorContextValue["request"] = null) => (
  <EditorContext value={{ refs, names: namesOf(refs, "client"), definition: EMPTY_DEFINITION, workflowId: "w1" as Id<"workflows">, request, stepLabel }}>{children}</EditorContext>
)
const address = { url: "https://example.com/in/abc", sample: null, receivedAt: null }
afterEach(cleanup)

describe("focus when the pressed button goes away", () => {
  it("goes to the address made here", () => {
    makeAddress.mockResolvedValue(null)
    const { rerender } = render(inEditor(<RequestAddress />))
    fireEvent.click(screen.getByRole("button", { name: "Create the address" }))
    rerender(inEditor(<RequestAddress />, address))
    expect(document.activeElement).toBe(screen.getByLabelText("Address"))
  })

  it("stays where it is when the address was made somewhere else", () => {
    const { rerender } = render(inEditor(<RequestAddress />))
    rerender(inEditor(<RequestAddress />, address))
    expect(document.activeElement).toBe(document.body)
  })

  it("goes to how many runs once quiet clients are left out", () => {
    const Form = clock.Form!
    function Clock() {
      const [trigger, setTrigger] = useState<TriggerOf<"clock">>({ type: "clock", every: "week", weekdays: [1], monthDay: 1, hour: 9, each: "client", repeat: { mode: "every" }, subtasks: false, scope: { join: "all", items: [] } })
      return <Form trigger={trigger} onChange={setTrigger} />
    }
    render(inEditor(<Clock />))
    fireEvent.click(screen.getByRole("button", { name: /Only clients with tasks done/ }))
    expect(screen.queryByRole("button", { name: /Only clients with tasks done/ })).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText("How many runs"))
  })

  it("moves along the conditions as they are removed, and to a new one", async () => {
    function Field() {
      const [value, setValue] = useState<Conditions>({ join: "all", items: [{ kind: "filled", field: "doneTasks", filled: true }, { kind: "filled", field: "doneTasks", filled: false }] })
      return <ConditionsField where="trigger" value={value} onChange={setValue} />
    }
    render(inEditor(<Field />))
    const removeLast = () => {
      const button = screen.getAllByRole("button", { name: /^Remove the condition/ }).at(-1)!
      button.focus()
      fireEvent.click(button)
    }
    const add = () => screen.getByRole("button", { name: "Add a condition" })
    removeLast()
    expect(document.activeElement).toBe(add())
    fireEvent.keyDown(add(), { key: "Enter" })
    fireEvent.click(screen.getAllByRole("menuitem")[0])
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("combobox", { name: "What to look at" }).at(-1)))
  })

  it("goes back to the button that asked, once the question is closed", async () => {
    function Ask() {
      const [isOpen, setIsOpen] = useState(false)
      return (
        <>
          <button onClick={() => setIsOpen(true)}>New address</button>
          <ConfirmDialog open={isOpen} onOpenChange={setIsOpen} title="Sure?" description="It stops." onConfirm={vi.fn()} />
        </>
      )
    }
    render(<Ask />)
    const button = screen.getByRole("button", { name: "New address" })
    button.focus()
    fireEvent.click(button)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(document.activeElement).toBe(button))
  })
})
