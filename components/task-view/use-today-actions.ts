"use client"

import { useMemo } from "react"
import { useConvex } from "convex/react"
import type { OptimisticLocalStore } from "convex/browser"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"
import type { MemberRef } from "@/components/task-view/row-model"
import { putOnMessage, takenOffMessage, whoseToday, type TodayState } from "@/components/task-view/today-state"
import { BULK_LIMIT, UNDO_MS, chunk } from "@/components/task-view/use-set-status"

type TaskIds = readonly Id<"tasks">[]
type PutOn = FunctionReturnType<typeof api.tasks.today.putOnToday>
type TakenOff = FunctionReturnType<typeof api.tasks.today.takeOffToday>

/** The star flips at once, wherever it is shown, and the task leaves or joins the person's group. */
const withPerson = (taskIds: TaskIds, userId: Id<"users">, on: boolean) => ({
  optimisticUpdate: (store: OptimisticLocalStore) => {
    for (const { args, value } of store.getAllQueries(api.tasks.today.plannedToday)) {
      if (!value) continue
      const next = { ...value }
      for (const id of taskIds) {
        const others = (value[id] ?? []).filter((other) => other !== userId)
        next[id] = on ? [...others, userId] : others
      }
      store.setQuery(api.tasks.today.plannedToday, args, next)
    }
    for (const { args, value } of store.getAllQueries(api.tasks.today.teamToday)) {
      if (!value) continue
      const loaded = new Set(value.rows.map((row) => row._id))
      const people = value.people.map((person) => {
        if (person.userId !== userId) return person
        const others = person.taskIds.filter((id) => !taskIds.includes(id))
        return { ...person, taskIds: on ? [...person.taskIds, ...taskIds.filter((id) => loaded.has(id) && !person.taskIds.includes(id))] : others }
      })
      store.setQuery(api.tasks.today.teamToday, args, { ...value, people })
    }
  },
})

const undoToast = (undo: () => Promise<void>) => ({
  duration: UNDO_MS,
  action: { label: "Undo", onClick: () => void undo().catch((err) => toastError(err, "Failed to undo")) },
})

/** Runs the parts one after the other. What was done before a part failed still counts, and can be undone. */
async function inParts<T>(taskIds: TaskIds, run: (ids: Id<"tasks">[]) => Promise<T>, failed: string) {
  const parts: { ids: Id<"tasks">[]; result: T }[] = []
  for (const ids of chunk(taskIds, BULK_LIMIT)) {
    try {
      parts.push({ ids, result: await run(ids) })
    } catch (err) {
      toastError(err, failed)
      break
    }
  }
  return parts
}

const sum = <T>(items: readonly T[], of: (item: T) => number) => items.reduce((total, item) => total + of(item), 0)

/**
 * Putting tasks on somebody's Today and taking them off (docs/prd-today.md),
 * from the star, its menu, the selection and T. Each says whose Today changed
 * and can be undone exactly. (What My Tasks does to its own list is
 * `useTodayWrites`.) `today` is the client's calendar day.
 */
export function useTodayActions({
  today,
  me,
  memberById,
}: {
  today: string
  me: Id<"users"> | null
  memberById: ReadonlyMap<Id<"users">, MemberRef>
}) {
  const convex = useConvex()

  return useMemo(() => {
    const putOn = (taskIds: TaskIds, userId: Id<"users">) =>
      inParts<PutOn>(
        taskIds,
        (ids) => convex.mutation(api.tasks.today.putOnToday, { taskIds: ids, userId, today }, withPerson(ids, userId, true)),
        "Failed to put on Today",
      )

    const add = async (taskIds: TaskIds, userId: Id<"users">) => {
      const parts = await putOn(taskIds, userId)
      if (parts.length === 0) return
      const assigned = sum(parts, (p) => p.result.assigned.length)
      const skipped = sum(parts, (p) => p.result.skipped)
      const marked = sum(parts, (p) => p.result.marks.length)
      if (marked + assigned === 0) {
        const said = skipped > 0 ? "Closed tasks can’t be on Today" : `Already on ${whoseToday(userId, me, memberById)}`
        return void toast.info(said)
      }
      const tasks = marked + sum(parts, (p) => p.result.already)
      toast.success(
        putOnMessage({ tasks, assigned, skipped }, taskIds.length > 1, userId, me, memberById),
        undoToast(async () => {
          for (const { ids, result } of parts) {
            await convex.mutation(
              api.tasks.today.undoPutOnToday,
              { userId, marks: result.marks, assigned: result.assigned },
              // Those that were on it before stay.
              result.already === 0 ? withPerson(ids, userId, false) : undefined,
            )
          }
        }),
      )
    }

    const takeOff = async (taskIds: TaskIds, userId: Id<"users">) => {
      const parts = await inParts<TakenOff>(
        taskIds,
        (ids) => convex.mutation(api.tasks.today.takeOffToday, { taskIds: ids, userId, today }, withPerson(ids, userId, false)),
        "Failed to take off Today",
      )
      if (parts.every((p) => p.result.taken.length === 0)) return
      const tasks = sum(parts, (p) => p.ids.length)
      const comesBack = parts.some((p) => p.result.laterDaysStay)
      toast.success(takenOffMessage(tasks, userId, me, memberById), {
        description: comesBack ? "It comes back on the next day it is planned for." : undefined,
        ...undoToast(async () => {
          let restored = 0
          for (const { ids, result } of parts) {
            const back = await convex.mutation(
              api.tasks.today.undoTakeOffToday,
              { userId, taken: result.taken },
              withPerson(ids, userId, true),
            )
            restored += back.restored
          }
          if (restored === 0) toast.info("Nothing to put back", { description: "The plan has changed since." })
        }),
      })
    }

    /** Puts the tasks on one person's Today, or takes them off. Nobody else's changes. */
    const setOn = async (taskIds: TaskIds, userId: Id<"users">, on: boolean) => {
      if (taskIds.length > 0) await (on ? add : takeOff)(taskIds, userId)
    }

    return {
      setOn,

      /** The star pressed: it changes the one person's Today, or asks whose. */
      press(taskId: Id<"tasks">, state: TodayState, openMenu: () => void) {
        if (state.kind === "hidden") return
        if (state.person) void setOn([taskId], state.person, state.kind === "off")
        else openMenu()
      },

      /** Without a message, where the list itself shows it (a task just made on My Tasks). */
      async putOnMine(taskId: Id<"tasks">) {
        if (me) await putOn([taskId], me)
      },
    }
  }, [convex, me, memberById, today])
}
