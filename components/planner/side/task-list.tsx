"use client"

import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import type { Id } from "@/convex/_generated/dataModel"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { groupSideTasks, type SideTask, type TaskOrder } from "@/lib/planner-side"
import type { PlannerSideProps } from "../contract"
import { ListGroupBar, ListGroupNote } from "./list-group-bar"
import { OrderMenu } from "./order-menu"
import { TaskListRow } from "./task-list-row"

const scrollIntoView = (row: HTMLElement | null) => row?.scrollIntoView({ block: "nearest" })

/** What is due soon, then everything else in the chosen order. */
export function TaskList({
  tasks,
  order,
  onOrderChange,
  todayYmd,
  draggedTaskId,
  createdTaskId,
  onTaskPointerDown,
  onOpenTask,
}: {
  tasks: readonly SideTask[]
  order: TaskOrder
  onOrderChange: (order: TaskOrder) => void
  /** Just added here: scrolled into view when it arrives. */
  createdTaskId: Id<"tasks"> | null
} & Pick<PlannerSideProps, "todayYmd" | "draggedTaskId" | "onTaskPointerDown" | "onOpenTask">) {
  const { timezone } = useOrgTimezone()
  const { dueSoon, rest } = groupSideTasks(tasks, { order, todayYmd })

  const group = (label: string, title: ReactNode, groupTasks: readonly SideTask[]) =>
    groupTasks.length > 0 ? (
      <section aria-label={label}>
        <ListGroupBar>
          {title}
          <ListGroupNote>{groupTasks.length}</ListGroupNote>
        </ListGroupBar>
        <ul>
          {groupTasks.map((task) => (
            <li key={task._id} ref={task._id === createdTaskId ? scrollIntoView : undefined} className="scroll-mt-10">
              <TaskListRow
                task={task}
                todayYmd={todayYmd}
                timezone={timezone}
                isDragged={task._id === draggedTaskId}
                onPointerDown={onTaskPointerDown}
                onOpen={onOpenTask}
              />
            </li>
          ))}
        </ul>
      </section>
    ) : null

  return (
    <div className="flex flex-col gap-1.5">
      {group("Due soon", "Due soon", dueSoon)}
      {group("Other tasks", <OrderMenu order={order} onChange={onOrderChange} />, rest)}
    </div>
  )
}

/** Rows of two lines, like the real ones. */
export function TaskListSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-2.5 pt-2" aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex gap-2">
          <Skeleton className="mt-0.75 size-3.5 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  )
}
