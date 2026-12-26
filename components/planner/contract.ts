import type { PointerEvent as ReactPointerEvent } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { PlanOp, PlanSaved } from "@/convex/planner"
import type { TimeOffKind } from "@/convex/lib/validators"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { TaskPanelItem } from "@/lib/planner"

/**
 * What the two halves of the Planner page share: the board
 * (components/planner/board) and the side panel (components/planner/side).
 * The page owns the state and hands both the same actions, so one ⌘Z undoes
 * whatever was done last, on either side.
 */

export type PlanSideTab = "plan" | "all" | "off"

export type TimeOffDraft = {
  /** Null = everyone, a public holiday. */
  userId: Id<"users"> | null
  kind: TimeOffKind
  /** Public holidays only. */
  name?: string
  startDate: string
  endDate: string
}

export type PlanActionOptions = {
  /** Shown in a toast with Undo. Left out = saved quietly, still undoable. */
  message?: string
  /** Changes in a row with the same tag are one step to undo. */
  tag?: string
}

export type PieceActionOptions = Omit<PlanActionOptions, "message"> & {
  /** A function is asked once it is saved: only then is it known who got assigned by it. */
  message?: string | ((saved: PlanSaved) => string | undefined)
}

/** Every change to the plan and to time off on the page. Each is optimistic, rolls back with a toast, and is one undo step. */
export type PlanActions = {
  /** One gesture: saved all or nothing. Resolves to the ids of the added pieces, or null when it failed. */
  applyPieces: (ops: PlanOp[], options?: PieceActionOptions) => Promise<Id<"planSegments">[] | null>
  /** Adds one, or with `id` changes that one. Resolves to its id, or null when it failed. */
  saveTimeOff: (
    entry: TimeOffDraft & { id?: Id<"timeOff"> },
    options?: PlanActionOptions,
  ) => Promise<Id<"timeOff"> | null>
  removeTimeOff: (entry: VisibleTimeOff, options?: PlanActionOptions) => Promise<void>
  undo: () => void
}

/** A viewport rectangle a popover opens at: a card, a day, a list row. */
export type AnchorRect = { left: number; top: number; width: number; height: number }

/**
 * components/planner/side/time-off-editor.tsx, opened from a day on the board
 * and from the Time off tab. Exports `TimeOffEditor`.
 */
export type TimeOffEditorProps = {
  /** An existing entry is saved on every change; a draft on "Add". */
  value: { entry: VisibleTimeOff } | { draft: TimeOffDraft }
  /** Whose it is; "Everyone" for a public holiday. */
  personName: string
  anchor: AnchorRect
  /** Around the entry: the length leaves public holidays out. */
  timeOff: readonly VisibleTimeOff[]
  actions: PlanActions
  onClose: () => void
  /** After "Add": the board scrolls there. */
  onAdded?: (startDate: string) => void
}

/** components/planner/side/planner-side.tsx. Exports `PlannerSide`. */
export type PlannerSideProps = {
  tab: PlanSideTab
  onTabChange: (tab: PlanSideTab) => void
  /** Undefined while loading. From `usePlannerPanelTasks`. */
  tasks: TaskPanelItem[] | undefined
  /**
   * What a drag would change, per task, in total minutes planned: the list
   * shows the hours left while the piece is still in the air.
   */
  plannedPreview: ReadonlyMap<Id<"tasks">, number> | null
  /** The page's category filter; empty = all. It narrows the list too. */
  categoryIds: ReadonlySet<string>
  todayYmd: string
  actions: PlanActions
  /** Presses on a row go here; the board's engine takes the drag over. A press without a move opens the task. */
  onTaskPointerDown: (event: ReactPointerEvent, task: TaskPanelItem) => void
  /** The task being dragged out, shown faded in its place. */
  draggedTaskId: Id<"tasks"> | null
  /** A piece from the board is held over the panel: show "Drop here to unplan". */
  dropToUnplan: boolean
  onOpenTask: (taskId: Id<"tasks">) => void
  /** Scrolls the board to a day, and unfolds and shows that person. */
  onShowOnBoard: (startDate: string, userId: Id<"users"> | null) => void
  /** Goes up by one each time "New task" is pressed: open and focus the composer. 0 = closed. */
  composerNonce: number
  onCloseComposer: () => void
}
