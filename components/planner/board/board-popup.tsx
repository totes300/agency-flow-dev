"use client"

import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { AnchorRect, PlanActions } from "@/components/planner/contract"
import { TimeOffEditor } from "@/components/planner/side/time-off-editor"
import type { TaskPanelItem } from "@/lib/planner"
import { DayPicker, type DrawnDays } from "./day-picker"
import { HoursBox } from "./hours-box"
import { findPiece, type PieceId, type PlanRows } from "./plan"
import type { PlanGestures } from "./use-plan-gestures"

/** The one thing that is open on the board. */
export type BoardPopupState =
  | { kind: "hours"; pieceId: PieceId }
  | { kind: "timeOff"; entryId: Id<"timeOff">; anchor: AnchorRect }
  | { kind: "pick"; days: DrawnDays }

const drawnRect = () => document.querySelector("[data-drawn]")?.getBoundingClientRect() ?? new DOMRect()

export function BoardPopup({
  popup,
  rows,
  timeOff,
  tasks,
  categoryIds,
  todayYmd,
  actions,
  gestures,
  onOpen,
  onClose,
}: {
  popup: BoardPopupState
  rows: PlanRows
  timeOff: readonly VisibleTimeOff[]
  tasks: readonly TaskPanelItem[] | undefined
  categoryIds: ReadonlySet<string>
  todayYmd: string
  actions: PlanActions
  gestures: PlanGestures
  onOpen: (popup: BoardPopupState) => void
  onClose: () => void
}) {
  switch (popup.kind) {
    case "hours": {
      const piece = findPiece(rows, popup.pieceId)
      return piece ? (
        <HoursBox
          key={piece._id}
          piece={piece}
          timeOff={timeOff}
          actions={actions}
          onSplit={gestures.split}
          onRemove={gestures.unplan}
          onClose={onClose}
        />
      ) : null
    }
    case "timeOff": {
      const entry = timeOff.find(({ _id }) => _id === popup.entryId)
      return entry ? (
        <TimeOffEditor
          value={{ entry }}
          personName={rows.find(({ user }) => user._id === entry.userId)?.user.name ?? "Everyone"}
          anchor={popup.anchor}
          timeOff={timeOff}
          actions={actions}
          onClose={onClose}
        />
      ) : null
    }
    case "pick": {
      const { days } = popup
      const [workCategoryId] = categoryIds
      return (
        <DayPicker
          days={days}
          tasks={tasks ?? []}
          categoryIds={categoryIds}
          todayYmd={todayYmd}
          timeOff={timeOff}
          onPick={(taskId) => gestures.planTask(taskId, days)}
          onCreate={(title) =>
            void gestures.planNewTask({
              ...days,
              title,
              workCategoryId: workCategoryId as Id<"workCategories"> | undefined,
            })
          }
          onTimeOff={async () => {
            // The time off takes the place of the drawn days, which are about to go.
            const { left, top, height } = drawnRect()
            const entryId = await gestures.addTimeOff(days)
            if (entryId) onOpen({ kind: "timeOff", entryId, anchor: { left, top, width: 1, height } })
          }}
          onClose={onClose}
        />
      )
    }
  }
}
