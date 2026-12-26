"use client"

import { useMemo, useState } from "react"
import { TreePalmIcon } from "lucide-react"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command"
import type { Id } from "@/convex/_generated/dataModel"
import { timeOffDays, type TimeOffSpan } from "@/convex/lib/planHours"
import type { DateSpan, TaskPanelItem } from "@/lib/planner"
import { formatDayCount, formatPlanHours, groupSideTasks, listedTasks, sideTasks, type SideTask } from "@/lib/planner-side"
import { PlanPopover } from "./plan-popover"

const MAX_TASKS = 7
/** "Create" takes a line too. */
const MAX_FOUND = 6
/** Typed words that mean a day off. */
const TIME_OFF_WORDS = /^(time|off|vac|hol|sick|leave)/i

export type DrawnDays = DateSpan & { userId: Id<"users"> }

/** What to put on the days that were drawn: a task, a new one, or time off. */
export function DayPicker({
  days,
  tasks,
  categoryIds,
  todayYmd,
  timeOff,
  onPick,
  onCreate,
  onTimeOff,
  onClose,
}: {
  days: DrawnDays
  tasks: readonly TaskPanelItem[]
  categoryIds: ReadonlySet<string>
  todayYmd: string
  timeOff: readonly TimeOffSpan[]
  onPick: (taskId: Id<"tasks">) => void
  onCreate: (title: string) => void
  onTimeOff: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState("")
  const title = query.trim()

  // In the order of the side panel's list.
  const openTasks = useMemo(() => {
    const { dueSoon, rest } = groupSideTasks(sideTasks(tasks, { preview: null, categoryIds }), { order: "new", todayYmd })
    return [...dueSoon, ...rest]
  }, [tasks, categoryIds, todayYmd])
  // What is still to plan is offered; a task that is planned already is found by its name.
  const found = listedTasks(openTasks, { toPlanOnly: !title, clientIds: [], search: title, draggedTaskId: null }).slice(
    0,
    title ? MAX_FOUND : MAX_TASKS,
  )

  const pick = (choose: () => void) => () => {
    onClose()
    choose()
  }
  const timeOffItem = (
    <CommandItem value="time-off" onSelect={pick(onTimeOff)}>
      <TreePalmIcon />
      Time off
      <CommandShortcut className="tracking-normal tabular-nums">
        {formatDayCount(timeOffDays(days, timeOff))}
      </CommandShortcut>
    </CommandItem>
  )

  return (
    <PlanPopover anchor="[data-drawn]" label="Plan these days" className="w-75 gap-0 p-0" onClose={onClose}>
      <Command shouldFilter={false}>
        <CommandInput
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder="Find a task or type a new one"
          aria-label="Find a task or type a new one"
        />
        <CommandList className="p-1">
          {TIME_OFF_WORDS.test(title) ? timeOffItem : null}
          {found.map((task) => (
            <CommandItem key={task._id} value={task._id} onSelect={pick(() => onPick(task._id))}>
              <TaskLine task={task} />
            </CommandItem>
          ))}
          {title ? (
            <CommandItem value="create" onSelect={pick(() => onCreate(title))}>
              <PlusNavIcon />
              <span className="min-w-0 truncate">Create “{title}”</span>
            </CommandItem>
          ) : (
            <>
              {found.length > 0 ? <CommandSeparator /> : null}
              {timeOffItem}
            </>
          )}
        </CommandList>
      </Command>
    </PlanPopover>
  )
}

function TaskLine({ task: { status, title, leftMinutes } }: { task: SideTask }) {
  return (
    <>
      {status ? <StatusIcon icon={status.icon} color={status.color} label={status.name} /> : null}
      <span className="min-w-0 truncate">{title}</span>
      {leftMinutes ? (
        <CommandShortcut className="tracking-normal tabular-nums">{formatPlanHours(leftMinutes)}</CommandShortcut>
      ) : null}
    </>
  )
}
