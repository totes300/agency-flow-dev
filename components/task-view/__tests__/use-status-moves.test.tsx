import { useRef, useState } from "react"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastInput } from "@/lib/motion"
import type { StatusRef, TaskRowDTO, TaskRowModel } from "@/components/task-view/row-model"
import { NO_MOVES, applyMoves, type StatusMoves } from "@/components/task-view/status-moves"
import { useStatusMoves } from "@/components/task-view/use-status-moves"
import type { SetStatusOptions } from "@/components/task-view/use-set-status"

const id = (s: string) => s as Id<"tasks">
const status = (_id: string, category: string) => ({ _id, name: _id, category }) as unknown as StatusRef
const statuses = [status("todo", "unstarted"), status("doing", "started"), status("done", "completed")]
const statusById = new Map(statuses.map((s) => [s._id, s]))
const makeRow = (taskId: string, statusId = "todo") => {
  const own = statuses.find((s) => (s._id as string) === statusId)!
  return { task: { _id: taskId, statusId }, status: own, category: own.category, isClosed: false } as unknown as TaskRowModel
}

const arm = vi.fn()
const setFocusedId = vi.fn()
/** The server: answers when told to, and its rows are what the list then loads. */
let answer: (ok: boolean) => void
let options: SetStatusOptions | undefined
const save = vi.fn((_tasks: readonly TaskRowDTO[], _status: Id<"statuses">, given?: SetStatusOptions) => {
  options = given
  return new Promise<boolean>((resolve) => (answer = resolve))
})

let setStatus: ReturnType<typeof useStatusMoves>
let load: (rows: TaskRowModel[]) => void

/** A list of open tasks, grouped by status. */
function List({ focusedId = null }: { focusedId?: Id<"tasks"> | null }) {
  const [loaded, setLoaded] = useState([makeRow("a"), makeRow("b"), makeRow("c", "doing")])
  const [moves, setMoves] = useState<StatusMoves>(NO_MOVES)
  const gridRef = useRef<HTMLDivElement>(null)
  const rows = applyMoves(loaded, moves)
  useLastInput()
  const set = useStatusMoves({
    enabled: true,
    gridRef,
    scrollerRef: gridRef,
    setMoves,
    arm,
    save,
    rowById: new Map(rows.map((r) => [r.task._id, r])),
    statusById,
    orderedIds: rows.map((r) => r.task._id),
    focusedId,
    setFocusedId,
    parentOf: () => null,
    staysInView: (_row, to) => to.category !== "completed",
    isGroupedByStatus: true,
  })
  return (
    <div ref={gridRef}>
      {rows.map((r) => <p key={r.task._id} data-task-id={r.task._id}>{r.task._id}: {r.status?.name}</p>)}
      <button type="button" onClick={() => { setStatus = set; load = setLoaded }} />
    </div>
  )
}

const show = (focusedId: Id<"tasks"> | null = null) => {
  const view = render(<List focusedId={focusedId} />)
  fireEvent.click(view.container.querySelector("button")!)
}
const lines = () => [...document.querySelectorAll("p")].map((p) => p.textContent)
const lit = () => document.querySelector("[data-lit]")?.getAttribute("data-task-id")
const change = (taskId: string, to: string) =>
  act(async () => void setStatus([{ _id: id(taskId) } as TaskRowDTO], to as Id<"statuses">))
const reply = (ok: boolean) => act(async () => answer(ok))
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("a task that stays is in its new group at once and lights up there for a moment", async () => {
  show()
  await change("a", "doing")
  expect(lines()[0]).toBe("a: doing")
  expect(arm).toHaveBeenCalled()
  expect(lit()).toBe("a")
  act(() => load([makeRow("a", "doing"), makeRow("b"), makeRow("c", "doing")]))
  await reply(true)
  expect(lines()[0]).toBe("a: doing")
  await pass(1100)
  expect(lit()).toBeUndefined()
})

it("a refused change goes back", async () => {
  show()
  await change("a", "doing")
  await reply(false)
  expect(lines()[0]).toBe("a: todo")
})

it("a task that leaves shows its new status first, although the server has already taken it out", async () => {
  show()
  await change("a", "done")
  act(() => load([makeRow("b"), makeRow("c", "doing")]))
  await reply(true)
  expect(lines()).toContain("a: done")
  await pass(560)
  expect(lines()).toEqual(["b: todo", "c: doing"])
  expect(options?.isInSight?.()).toBe(false)
})

it("after a key it leaves sooner", async () => {
  show()
  fireEvent.keyDown(document.body, { key: "d" })
  await change("a", "done")
  act(() => load([makeRow("b"), makeRow("c", "doing")]))
  await reply(true)
  await pass(240)
  expect(lines()).toEqual(["b: todo", "c: doing"])
})

it("the keyboard's focus stays behind, on the row that takes the place", async () => {
  show(id("a"))
  await change("a", "doing")
  expect(setFocusedId).toHaveBeenCalledExactlyOnceWith("b")
})

it("a second press while the first is on its way changes nothing", async () => {
  show()
  await change("a", "done")
  await change("a", "doing")
  expect(save).toHaveBeenCalledOnce()
})

it("Undo brings the task back and lights it up", async () => {
  show()
  await change("a", "done")
  act(() => load([makeRow("b"), makeRow("c", "doing")]))
  await reply(true)
  await pass(560)
  act(() => options?.onUndo?.())
  act(() => load([makeRow("a"), makeRow("b"), makeRow("c", "doing")]))
  expect(lit()).toBe("a")
})
