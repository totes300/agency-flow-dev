"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { isClosedCategory } from "@/convex/tasks/model"
import { lastInputWasKey } from "@/lib/motion"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"
import { focusAfter, type StatusMove, type StatusMoves } from "@/components/task-view/status-moves"
import type { TaskActions } from "@/components/task-view/use-task-actions"

/** How long a task that leaves shows its new status first. A struck-through title takes longer to read. */
const HOLD_MS = { closed: 560, other: 200, key: 240 } as const
/** As long as the `light-up` animation. */
const LIT_MS = 1100
/** The sticky group bar covers this much at the top of the list. */
const BAR_PX = 44

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/**
 * Status changes made on the list, so you can follow the task: it says its new
 * status where it stands, then glides to its new group and lights up there, or
 * leaves. The keyboard's focus stays behind, on the row that takes its place.
 *
 * It only shows the change; `save` makes it (`useSetStatus`), and is told
 * whether the result can be seen, since then no toast has to say it.
 */
export function useStatusMoves({
  enabled,
  gridRef,
  scrollerRef,
  setMoves,
  arm,
  save,
  rowById,
  statusById,
  orderedIds,
  focusedId,
  setFocusedId,
  parentOf,
  staysInView,
  isGroupedByStatus,
}: {
  /** The list is on screen, not a board or a day. */
  enabled: boolean
  gridRef: RefObject<HTMLElement | null>
  scrollerRef: RefObject<HTMLElement | null>
  setMoves: Dispatch<SetStateAction<StatusMoves>>
  /** `useGlide`'s: the next change of places may move. */
  arm: () => void
  save: TaskActions["setStatus"]
  rowById: ReadonlyMap<Id<"tasks">, TaskRowModel>
  statusById: ReadonlyMap<Id<"statuses">, StatusRef> | undefined
  orderedIds: readonly Id<"tasks">[]
  /** The keyboard's row; null when it doesn't step through the list (a task is open beside it). */
  focusedId: Id<"tasks"> | null
  setFocusedId: (id: Id<"tasks"> | null) => void
  parentOf: (id: Id<"tasks">) => Id<"tasks"> | null
  /** Whether the view still shows this task with that status. */
  staysInView: (row: TaskRowModel, status: StatusRef) => boolean
  isGroupedByStatus: boolean
}): TaskActions["setStatus"] {
  const context = { enabled, save, rowById, statusById, orderedIds, focusedId, parentOf, staysInView, isGroupedByStatus }
  const latest = useRef(context)
  useEffect(() => {
    latest.current = context
  })
  const busy = useRef(new Set<Id<"tasks">>())
  /** Lights up once it is there with this status. */
  const awaited = useRef<{ id: Id<"tasks">; statusId: Id<"statuses"> } | null>(null)

  useLayoutEffect(() => {
    const wanted = awaited.current
    if (!wanted) return
    const row = rowById.get(wanted.id)
    if (!row || row.isHeld || row.task.statusId !== wanted.statusId) return
    awaited.current = null
    const element = rowElement(gridRef.current, wanted.id)
    if (!element) return
    element.toggleAttribute("data-lit", true)
    window.setTimeout(() => element.removeAttribute("data-lit"), LIT_MS)
  })

  return useCallback<TaskActions["setStatus"]>(
    async (tasks, statusId, options) => {
      const { enabled, save, rowById, statusById, orderedIds, parentOf, staysInView, isGroupedByStatus } = latest.current
      const status = statusById?.get(statusId)
      const row = tasks.length === 1 ? rowById.get(tasks[0]._id) : undefined
      if (!enabled || !status) return await save(tasks, statusId, options)
      if (!row || !orderedIds.includes(row.task._id)) {
        arm()
        return await save(tasks, statusId, options)
      }
      const id = row.task._id
      const before = row.task.statusId
      // A second press while the first is on its way.
      if (busy.current.has(id)) return false
      if (before === statusId) return await save(tasks, statusId, options)

      const setMove = (move: StatusMove | null) =>
        setMoves((moves) => {
          const next = new Map(moves)
          if (move) next.set(id, move)
          else next.delete(id)
          return next
        })
      const passFocus = () => {
        const { focusedId, orderedIds } = latest.current
        if (focusedId && (focusedId === id || parentOf(focusedId) === id)) setFocusedId(focusAfter(orderedIds, id, parentOf))
      }
      const undone = () => {
        options?.onUndo?.()
        arm()
        awaited.current = { id, statusId: before }
      }

      busy.current.add(id)
      const settle = () => {
        setMove(null)
        busy.current.delete(id)
      }

      if (!staysInView(row, status)) {
        const held = wait(lastInputWasKey() ? HOLD_MS.key : isClosedCategory(status.category) ? HOLD_MS.closed : HOLD_MS.other)
        setMove({ phase: "held", row, status })
        const saved = save(tasks, statusId, { ...options, onUndo: undone, isInSight: () => false })
        // Not awaited: whoever asked can go on (the panel shows the next task) while the row is still there.
        void Promise.all([saved, held]).then(([ok]) => {
          if (ok) {
            passFocus()
            arm()
          }
          settle()
        })
        return await saved
      }

      const parentId = parentOf(id)
      const changesPlace = isGroupedByStatus && !(parentId && orderedIds.includes(parentId))
      if (changesPlace) {
        passFocus()
        arm()
        awaited.current = { id, statusId }
      }
      setMove({ phase: "moved", row, status })
      const saved = await save(tasks, statusId, {
        ...options,
        onUndo: changesPlace ? undone : options?.onUndo,
        isInSight: () => isInSight(gridRef.current, scrollerRef.current, id),
      })
      // Refused: it goes back, and does not light up when it gets this status some other time.
      if (!saved) {
        if (awaited.current?.id === id) awaited.current = null
        arm()
      }
      settle()
      return saved
    },
    [arm, gridRef, scrollerRef, setFocusedId, setMoves],
  )
}

const rowElement = (grid: HTMLElement | null, id: Id<"tasks">) => grid?.querySelector<HTMLElement>(`[data-task-id="${id}"]`) ?? null

/** Whether the whole row can be seen where it belongs, also while it is still gliding there. */
export function isInSight(grid: HTMLElement | null, scroller: HTMLElement | null, id: Id<"tasks">): boolean {
  const row = rowElement(grid, id)
  if (!grid || !scroller || !row) return false
  // The list may be longer than the page it is on (a project's Overview).
  const view = scroller.getBoundingClientRect()
  let top = grid.getBoundingClientRect().top
  for (let el: HTMLElement | null = row; el && el !== grid; el = el.offsetParent as HTMLElement | null) top += el.offsetTop
  return top >= Math.max(view.top, 0) + BAR_PX && top + row.offsetHeight <= Math.min(view.bottom, window.innerHeight)
}
