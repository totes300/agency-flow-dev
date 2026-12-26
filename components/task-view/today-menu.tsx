"use client"

import { useState } from "react"
import { useConvexAuth } from "convex/react"
import { CheckIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { TodayOnNavIcon } from "@/components/icons/nav-icons"
import type { MemberRef, RefIndex, TaskRowDTO } from "@/components/task-view/row-model"
import { dayLabel } from "@/components/task-view/today-state"
import { useTodayActions } from "@/components/task-view/use-today-actions"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { UserAvatar } from "@/components/user-avatar"
import { fold } from "@/lib/fold"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useToday } from "@/lib/hooks/use-today"
import { cn } from "@/lib/utils"

/** Everybody with a Today: who is on one of the tasks already, then the rest. The viewer leads either part. */
function peopleFor(tasks: readonly TaskRowDTO[], index: RefIndex): { onTask: MemberRef[]; others: MemberRef[] } {
  const { me, members } = index.refs
  const assigned = new Set(tasks.flatMap((t) => t.assigneeIds))
  const people = members
    .filter((m) => !m.isAgent)
    .sort((a, b) => Number(b._id === me) - Number(a._id === me) || a.name.localeCompare(b.name))
  return { onTask: people.filter((m) => assigned.has(m._id)), others: people.filter((m) => !assigned.has(m._id)) }
}

/**
 * "Put on Today for…" (docs/prd-today.md): one pick hands the tasks to a
 * person, so it assigns them too. A tick is somebody who has all of them on
 * their Today; picking them again takes the tasks off. Beside each name stands
 * how much is on that Today already.
 *
 * It closes on a pick. Only for one task with several assignees it stays open,
 * to go through them.
 */
export function TodayMenu({
  tasks,
  index,
  onPicked,
}: {
  tasks: readonly TaskRowDTO[]
  index: RefIndex
  /** A pick that is the last one. */
  onPicked: () => void
}) {
  const { isAuthenticated } = useConvexAuth()
  const today = useToday()
  const { me } = index.refs
  const { memberById } = index
  const { data: planned } = useOptionalQuery(api.tasks.today.plannedToday, isAuthenticated ? { today } : "skip")
  const { data: days } = useOptionalQuery(api.tasks.today.peopleToday, isAuthenticated ? { today } : "skip")
  const { setOn } = useTodayActions({ today, me, memberById })
  // As it was when it opened: somebody picked must not jump to the other part.
  const [{ onTask, others }] = useState(() => peopleFor(tasks, index))
  const [staysOpen] = useState(tasks.length === 1 && onTask.length > 1)
  const [search, setSearch] = useState("")
  const wanted = fold(search.trim())
  const found = (people: readonly MemberRef[]) => people.filter((m) => fold(m.name).includes(wanted))
  const taskIds = tasks.map((t) => t._id)
  const hasAll = (userId: Id<"users">) => taskIds.every((id) => planned?.[id]?.includes(userId))

  const pick = (userId: Id<"users">) => {
    void setOn(taskIds, userId, !hasAll(userId))
    if (!staysOpen) onPicked()
  }

  const rowOf = (person: MemberRef) => {
    const on = hasAll(person._id)
    return (
      <CommandItem key={person._id} value={person._id} className="h-8.5" onSelect={() => pick(person._id)}>
        <UserAvatar size="xs" name={person.name} imageUrl={person.imageUrl} />
        <span className="min-w-0 truncate">{person._id === me ? "You" : person.name}</span>
        {on ? <span className="sr-only">. On their Today</span> : null}
        <CommandShortcut className="flex shrink-0 items-center gap-2 tracking-normal tabular-nums">
          {dayLabel(days?.find((d) => d.userId === person._id))}
          <CheckIcon className={cn("text-today!", !on && "invisible")} />
        </CommandShortcut>
      </CommandItem>
    )
  }
  const first = found(onTask)
  const rest = found(others)

  return (
    <Command shouldFilter={false} label="Put on Today for">
      <div className="flex items-center gap-1 pr-2 pl-3">
        <TodayOnNavIcon size={15} className="mt-1 shrink-0 text-today" />
        <div className="min-w-0 flex-1">
          <CommandInput placeholder="Put on Today for…" value={search} onValueChange={setSearch} />
        </div>
        <Kbd className="mt-1">T</Kbd>
      </div>
      <CommandList className="max-h-75">
        <CommandEmpty>Nobody by that name</CommandEmpty>
        {first.length > 0 ? <CommandGroup>{first.map(rowOf)}</CommandGroup> : null}
        {first.length > 0 && rest.length > 0 ? <CommandSeparator /> : null}
        {rest.length > 0 ? <CommandGroup>{rest.map(rowOf)}</CommandGroup> : null}
      </CommandList>
    </Command>
  )
}
