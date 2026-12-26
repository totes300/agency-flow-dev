"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useToday } from "@/lib/hooks/use-today"
import { buildRowModels, indexRefs, type MemberRef, type TaskRowModel } from "@/components/task-view/row-model"
import type { PropertyMenuKind, PropertyMenuRequest } from "@/components/task-view/property-menus"
import { sunStateFor, whoseToday, type SunState } from "@/components/task-view/sun"
import { useTaskActions } from "@/components/task-view/use-task-actions"
import { useTodayActions } from "@/components/task-view/use-today-actions"
import { useToggleTaskTimer } from "@/components/task-view/use-toggle-task-timer"
import { isHeldToggle } from "@/components/task-view/use-task-keyboard"
import { overlayOpen } from "@/lib/overlay-open"

/** `tasks.queries.getDetail` / `getByIdentifier` (§5.4): the row DTO + description, parent, permissions, per-user state. */
export type TaskDetailDTO = NonNullable<FunctionReturnType<typeof api.tasks.queries.getDetail>>

/** Sub-tasks are one level deep (D6), and an archived task takes no new ones. */
export function canAddSubtask(task: TaskDetailDTO): boolean {
  return task.parentTaskId === null && task.archivedAt === null && task.permissions.editable.subtasks
}

const NO_MEMBERS: ReadonlyMap<Id<"users">, MemberRef> = new Map()

/** The Today row of the open task: the suns of the list behind it carry the same menu anchor. */
const TODAY_CELL = "[data-today-cell]"

/** The Today property row (D9): the sun's state on the open task and whose day it means. */
export type DetailSun = {
  state: SunState
  /** "your", "Bob's", …: who has it today, else who can (empty when hidden/disabled). */
  whose: string
  /** Changes the one person's day, or opens the menu of several, at the Today row unless told where. */
  press: (anchor?: HTMLElement) => void
}

/**
 * Everything the drawer and the full page share for one open task
 * (docs/prd-tasks-refactor.md §6.2): the resolved row model (names from
 * `workspaceRefs`), its sub-tasks as row models, one `PropertyMenu` request
 * for the property panel and the sub-task cells, the sun (D9) and the timer
 * (T / Y inside an open task), and `markViewed` on open (§4.3).
 */
export function useTaskDetailController(task: TaskDetailDTO | null | undefined, { isAdmin }: { isAdmin: boolean }) {
  const { isAuthenticated } = useConvexAuth()
  const today = useToday()
  const refs = useQuery(api.workspaceRefs.get, isAuthenticated ? {} : "skip")
  const index = useMemo(() => (refs ? indexRefs(refs) : null), [refs])
  const memberById = index?.memberById ?? NO_MEMBERS

  const row: TaskRowModel | null = useMemo(
    () => (task && index ? buildRowModels([task], { [task._id]: task.perUser }, index)[0] : null),
    [task, index],
  )

  // Sub-tasks are one level deep (D6): a sub-task has none.
  const subtasks = useQuery(
    api.tasks.queries.subtasks,
    isAuthenticated && task && !task.parentTaskId ? { parentTaskId: task._id, today } : "skip",
  )
  const subtaskRows: TaskRowModel[] | undefined = useMemo(
    () => (subtasks && index ? buildRowModels(subtasks.rows, subtasks.perUser, index) : undefined),
    [subtasks, index],
  )

  // Added up here, not stored. Unknown (null) while loading and when only the first sub-tasks were read.
  const subtaskMinutes = useMemo(
    () => (subtasks && !subtasks.truncated ? subtasks.rows.reduce((sum, r) => sum + r.trackedMinutes, 0) : null),
    [subtasks],
  )

  // ─── Property menu (priority, labels, start date + sub-task cells) ─────────
  const actions = useTaskActions()
  const taskId = task?._id
  // The menu belongs to the task it was opened on: stepping to another task closes it.
  const [menuState, setMenuState] = useState<{ forTask: Id<"tasks"> | undefined; request: PropertyMenuRequest } | null>(null)
  const menu = menuState && menuState.forTask === taskId ? menuState.request : null
  const openMenu = useCallback(
    (kind: PropertyMenuKind, menuTaskId: Id<"tasks">, anchor: HTMLElement) => {
      setMenuState((current) =>
        current && current.forTask === taskId && current.request.anchor === anchor && current.request.kind === kind
          ? null
          : { forTask: taskId, request: { kind, taskIds: [menuTaskId], anchor } },
      )
    },
    [taskId],
  )
  const closeMenu = useCallback(() => setMenuState(null), [])
  const menuTasks = useMemo(() => {
    if (!menu) return []
    return menu.taskIds.flatMap((id) => {
      if (task && id === task._id) return [task]
      return subtaskRows?.find((r) => r.task._id === id)?.task ?? []
    })
  }, [menu, subtaskRows, task])

  // ─── Today (D9) and the timer ──────────────────────────────────────────────
  const { data: planned } = useOptionalQuery(api.tasks.today.plannedToday, isAuthenticated && task ? { today } : "skip")
  const todayActions = useTodayActions({ today, me: refs?.me ?? null, memberById })
  const sun: DetailSun = useMemo(() => {
    const state: SunState = row && refs ? sunStateFor(row, { me: refs.me, isAdmin }, planned, memberById) : { kind: "hidden" }
    const whose =
      (state.kind === "on" || state.kind === "off") && refs
        ? whoseToday(state.kind === "on" ? state.planned : state.targets, refs.me, memberById)
        : ""
    return {
      state,
      whose,
      press: (anchor) => {
        if (!row) return
        todayActions.pressSun(row.task._id, state, () => {
          const at = anchor ?? document.querySelector<HTMLElement>(TODAY_CELL)
          if (at) openMenu("today", row.task._id, at)
        })
      },
    }
  }, [isAdmin, memberById, openMenu, planned, refs, row, todayActions])

  const toggleTaskTimer = useToggleTaskTimer()
  const toggleTimer = useCallback(() => {
    if (row) void toggleTaskTimer(row.task._id, { isClosed: row.isClosed, hasProject: row.task.projectId !== null })
  }, [row, toggleTaskTimer])

  useMarkViewed(task)

  return {
    today,
    refs,
    index,
    memberById,
    row,
    subtaskRows,
    subtaskMinutes,
    subtasksTruncated: subtasks?.truncated ?? false,
    actions,
    menu,
    menuTasks,
    openMenu,
    closeMenu,
    sun,
    toggleTimer,
  }
}

/**
 * Marks the open task viewed (§4.3), which resets its unread comments and the
 * unseen dot: once when it opens, and again when something new happens on it
 * while it is open. Only what is on screen is viewed: a page in the
 * background waits until somebody looks at it.
 */
export function useMarkViewed(task: Pick<TaskDetailDTO, "_id" | "perUser"> | null | undefined) {
  const markViewed = useMutation(api.tasks.userState.markViewed)
  const taskId = task?._id
  const comments = task?.perUser.unreadComments ?? 0
  const changes = task?.perUser.hasUnseenChanges ?? false
  /** The open task, once it was marked: from then on only news is a reason to write. */
  const marked = useRef<Id<"tasks"> | undefined>(undefined)

  useEffect(() => {
    if (marked.current !== taskId) marked.current = undefined
    if (!taskId || (marked.current && comments === 0 && !changes)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", start)
    }
    const start = () => {
      clearTimeout(timer)
      if (document.visibilityState !== "visible") return
      timer = setTimeout(() => {
        stop()
        marked.current = taskId
        markViewed({ taskId }).catch(() => {
          // Best effort: a failed stamp only leaves the row's unread state.
        })
      }, 500)
    }
    document.addEventListener("visibilitychange", start)
    start()
    return stop
  }, [changes, comments, markViewed, taskId])
}

export type TaskDetailController = ReturnType<typeof useTaskDetailController>

/**
 * Keys inside an open task (U10): J/K step through the list it was opened
 * from, T plans it for today (D9), Y starts/stops its timer, D marks it done,
 * M goes to the comment field, ⌘⇧O (Ctrl+Shift+O) adds a sub-task. A key
 * without a handler is left alone. Ignored while typing (⌘⇧O works inside the
 * sub-task composer), with another modifier held, or while a dialog/menu is open.
 */
export function useTaskDetailKeys(handlers: {
  enabled: boolean
  onStep?: (direction: "next" | "prev") => void
  onToday?: () => void
  onTimer?: () => void
  onDone?: () => void
  onComment?: () => void
  onAddSubtask?: () => void
}) {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const h = ref.current
      if (!h.enabled || e.defaultPrevented) return
      const addSubtask = (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "o"
      if ((e.metaKey || e.ctrlKey || e.altKey) && !addSubtask) return
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']")) &&
        !(addSubtask && target.closest("[data-subtask-composer]"))
      ) {
        return
      }
      if (overlayOpen()) return
      const { onStep } = h
      const run = addSubtask ? h.onAddSubtask : {
        j: onStep && (() => onStep("next")),
        k: onStep && (() => onStep("prev")),
        t: h.onToday,
        y: h.onTimer,
        d: h.onDone,
        m: h.onComment,
      }[e.key.toLowerCase()]
      if (!run) return
      e.preventDefault()
      if (isHeldToggle(e)) return
      run()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])
}
