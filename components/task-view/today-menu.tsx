"use client"

import { useEffect, useMemo, useRef } from "react"
import { useConvexAuth } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { CheckIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { TaskRowDTO, RefIndex } from "@/components/task-view/row-model"
import { sunTargets } from "@/components/task-view/sun"
import { useTodayActions } from "@/components/task-view/use-today-actions"
import { Command, CommandGroup, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { UserAvatar } from "@/components/user-avatar"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useToday } from "@/lib/hooks/use-today"
import { formatPlanHours } from "@/lib/planner-side"
import { cn } from "@/lib/utils"

type AssigneeToday = FunctionReturnType<typeof api.tasks.today.assigneesToday>[number]

/** "off today", "5h today", "2 tasks today" when none of them has hours, or "free"; nothing until it is known. */
export function dayLabel(person: Omit<AssigneeToday, "userId"> | undefined): string {
  if (!person) return ""
  if (person.off) return "off today"
  if (Math.round(person.minutes) > 0) return `${formatPlanHours(person.minutes)} today`
  if (person.tasks > 0) return `${person.tasks} ${person.tasks === 1 ? "task" : "tasks"} today`
  return "free"
}

/**
 * "Today for": the menu of an admin's sun when more than one person is on the
 * task (docs/prd-tasks-refactor.md D9). A tick is that person having the task
 * on their list of today; picking somebody changes their day alone, and the
 * menu stays open for the next. What they already have today stands beside
 * the name, the same hours as in the Planner.
 */
export function TodayMenu({ task, index }: { task: TaskRowDTO; index: RefIndex }) {
  const { isAuthenticated } = useConvexAuth()
  const today = useToday()
  const { me } = index.refs
  const { memberById } = index
  const { data: planned } = useOptionalQuery(api.tasks.today.plannedToday, isAuthenticated ? { today } : "skip")
  const { data: days } = useOptionalQuery(
    api.tasks.today.assigneesToday,
    isAuthenticated ? { taskId: task._id, today } : "skip",
  )
  const { setPerson } = useTodayActions({ today, me, memberById })
  const people = useMemo(
    () => sunTargets(task.assigneeIds, { me, isAdmin: true }).flatMap((id) => memberById.get(id) ?? []).filter((m) => !m.isAgent),
    [me, memberById, task.assigneeIds],
  )

  // There is no search field to take the focus, so the list takes the arrow keys itself.
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => listRef.current?.focus(), [])

  return (
    <Command ref={listRef} label="Today for" className="outline-none">
      <CommandList>
        <CommandGroup heading="Today for">
          {people.map((person) => {
            const on = planned?.[task._id]?.includes(person._id) ?? false
            return (
              <CommandItem key={person._id} value={person._id} onSelect={() => void setPerson(task._id, person._id, !on)}>
                <UserAvatar size="xs" name={person.name} imageUrl={person.imageUrl} />
                <span className="min-w-0 truncate">{person._id === me ? "You" : person.name}</span>
                {on ? <span className="sr-only">. Selected</span> : null}
                <CommandShortcut className="flex shrink-0 items-center gap-2 tracking-normal tabular-nums">
                  {dayLabel(days?.find((d) => d.userId === person._id))}
                  <CheckIcon className={cn("text-today", !on && "invisible")} />
                </CommandShortcut>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
