// An existing time off is saved on every change, a draft only on Add.

import type { ComponentProps } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { TimeOffEditor } from "../time-off-editor"
import { timeOff } from "./fixture"

const server = vi.hoisted(() => ({ grid: undefined as unknown }))
vi.mock("convex/react", () => ({ useQueries: () => ({ value: server.grid }) }))

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.DOMRect ??= class {
  constructor(public x: number, public y: number, public width: number, public height: number) {}
} as unknown as typeof DOMRect

const saveTimeOff = vi.fn()
const removeTimeOff = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T12:00:00Z") })
  server.grid = undefined
  saveTimeOff.mockReset().mockResolvedValue("o1")
  removeTimeOff.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

type Props = ComponentProps<typeof TimeOffEditor>
function show(props: Pick<Props, "value"> & Partial<Props>) {
  const all: Props = {
    personName: "Lili Szabó",
    anchor: { left: 0, top: 0, width: 10, height: 10 },
    timeOff: [],
    actions: { applyPieces: vi.fn(), saveTimeOff, removeTimeOff, undo: vi.fn() },
    onClose: vi.fn(),
    onAdded: vi.fn(),
    ...props,
  }
  render(<TimeOffEditor {...all} />)
  return all
}
const lili = "lili" as Id<"users">
/** A day in January 2027: the calendar opens on the month of the chosen date. */
const pickDay = (field: "From" | "To", day: RegExp) => {
  fireEvent.click(screen.getByLabelText(field))
  fireEvent.click(screen.getByRole("button", { name: day }))
}

it("saves a new kind quietly and new dates with a message", () => {
  server.grid = {
    rows: [{ segments: [
      { taskId: "a", startDate: "2027-01-05", endDate: "2027-01-06" },
      { taskId: "a", startDate: "2027-01-07", endDate: "2027-01-07" },
      { taskId: "b", startDate: "2027-01-12", endDate: "2027-01-14" },
      { taskId: "c", startDate: "2027-01-13", endDate: "2027-01-13" },
    ] }],
  }
  show({ value: { entry: timeOff("o1") } })
  expect(screen.getByText("5 days")).toBeTruthy()

  fireEvent.click(screen.getByRole("radio", { name: "Sick" }))
  expect(saveTimeOff).toHaveBeenLastCalledWith(expect.objectContaining({ id: "o1", kind: "sick" }), undefined)

  pickDay("To", /January 12th/)
  expect(screen.getByText("7 days")).toBeTruthy()
  expect(saveTimeOff).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "o1", kind: "sick", startDate: "2027-01-04", endDate: "2027-01-12" }),
    { message: "Lili Szabó is off Mon 4 – Tue 12. 2 planned tasks fall on those days." },
  )
})

it("goes back to what is saved when saving fails", async () => {
  saveTimeOff.mockResolvedValue(null)
  show({ value: { entry: timeOff("o1") } })
  fireEvent.click(screen.getByRole("radio", { name: "Other" }))
  expect(screen.getByRole("radio", { name: "Other" }).getAttribute("aria-checked")).toBe("true")
  await waitFor(() => expect(screen.getByRole("radio", { name: "Vacation" }).getAttribute("aria-checked")).toBe("true"))
})

it("adds a draft only on Add", () => {
  const draft = { userId: lili, kind: "vacation" as const, startDate: "2027-01-04", endDate: "2027-01-04" }
  const { onClose, onAdded } = show({ value: { draft } })
  fireEvent.click(screen.getByRole("radio", { name: "Sick" }))
  expect(saveTimeOff).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  expect(saveTimeOff).toHaveBeenCalledWith({ ...draft, kind: "sick" }, { message: "Lili Szabó is off Mon 4." })
  expect(onClose).toHaveBeenCalled()
  expect(onAdded).toHaveBeenCalledWith("2027-01-04")
})

it("removes", () => {
  const entry = timeOff("o1")
  show({ value: { entry } })
  fireEvent.click(screen.getByRole("button", { name: "Remove" }))
  expect(removeTimeOff).toHaveBeenCalledWith(entry, { message: "Vacation removed" })
})

it("a public holiday has a name instead of a kind, and never an empty one", () => {
  const entry = timeOff("o1", { userId: null, kind: "holiday", name: "Christmas", startDate: "2026-12-25", endDate: "2026-12-26" })
  show({ value: { entry }, personName: "Everyone" })
  expect(screen.queryByRole("radio")).toBeNull()
  expect(screen.getByText("1 day")).toBeTruthy()

  const name = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" })
  name.focus()
  fireEvent.change(name, { target: { value: "  " } })
  fireEvent.blur(name)
  expect(name.value).toBe("Christmas")
  expect(saveTimeOff).not.toHaveBeenCalled()

  fireEvent.change(name, { target: { value: "Xmas" } })
  fireEvent.blur(name)
  expect(saveTimeOff).toHaveBeenCalledWith(expect.objectContaining({ id: "o1", name: "Xmas" }), undefined)
})

it("saves a typed name when a click elsewhere closes the editor", async () => {
  const { onClose } = show({
    value: { entry: timeOff("o1", { userId: null, kind: "holiday", name: "Christmas" }) },
    personName: "Everyone",
  })
  const name = screen.getByRole("textbox", { name: "Name" })
  name.focus()
  fireEvent.change(name, { target: { value: "Xmas" } })
  // Radix starts to listen for clicks outside a tick after it opens.
  await new Promise((resolve) => setTimeout(resolve))
  fireEvent.pointerDown(document.body)
  expect(onClose).toHaveBeenCalled()
  expect(saveTimeOff).toHaveBeenCalledWith(expect.objectContaining({ name: "Xmas" }), undefined)
})
