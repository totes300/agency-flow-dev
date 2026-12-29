// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { RecordPicker } from "@/components/workflows/panel/record-picker"

const TASKS = [
  { _id: "t1", identifier: "NORT-1", title: "Homepage design", statusId: "s1" },
  { _id: "t2", identifier: "NORT-2", title: "Checkout page build", statusId: "s1" },
]
const server = vi.hoisted(() => ({ tasks: [] as { _id: string; identifier: string; title: string; statusId: string }[] }))
// As the real one, it gives the same list again for the same question.
vi.mock("convex/react", async () => {
  const { useMemo } = await import("react")
  return { useQuery: (_: unknown, { search = "" }: { search?: string }) => useMemo(() => server.tasks.filter(({ title }) => title.toLowerCase().includes(search)), [search]) }
})
vi.mock("@/components/workflows/editor-context", () => ({ useEditorContext: () => ({ refs: { statuses: [], clients: [], members: [] } }) }))

beforeEach(() => {
  vi.useFakeTimers()
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const open = () => {
  const onPick = vi.fn()
  render(<RecordPicker kind="task" value={null} onPick={onPick} />)
  fireEvent.click(screen.getByRole("button"))
  return { onPick, input: screen.getByRole("combobox") }
}
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } })
const settle = () => act(() => vi.advanceTimersByTime(300))

it("Enter picks the first task that was found, never one of the search before", () => {
  server.tasks = TASKS
  const { onPick, input } = open()
  settle()
  type(input, "checkout")
  fireEvent.keyDown(input, { key: "Enter" })
  expect(onPick).not.toHaveBeenCalled()
  settle()
  fireEvent.keyDown(input, { key: "Enter" })
  expect(onPick).toHaveBeenCalledWith({ id: "t2", key: "NORT-2", title: "Checkout page build" })
})

it("says whether nothing matches or there is nothing at all", () => {
  server.tasks = []
  const { input } = open()
  settle()
  expect(screen.getByText("This workspace has no tasks yet")).toBeTruthy()
  type(input, "x")
  settle()
  expect(screen.getByText("No tasks found")).toBeTruthy()
})
