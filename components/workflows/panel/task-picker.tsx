"use client"

import { useEffect, useId, useState } from "react"
import { useQuery } from "convex/react"
import { ChevronDownIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useEditorContext } from "@/components/workflows/editor-context"
import { StatusIcon } from "@/components/icons/status-icon"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Field, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useLastDefined } from "@/lib/hooks/use-last-defined"

export type PickedTask = { id: Id<"tasks">; identifier: string; title: string }

const LIMIT = 20
const SEARCH_DEBOUNCE_MS = 200

/** Any task of the workspace: closed ones and sub-tasks can start a workflow too. */
export function TaskPicker({ label, value, onPick }: { label: string; value: PickedTask | null; onPick: (task: PickedTask) => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="field" size="lg" className="w-full min-w-0 justify-start" data-placeholder={value ? undefined : ""}>
            {value ? <span className="text-xs text-muted-foreground tabular-nums">{value.identifier}</span> : null}
            <span className="min-w-0 flex-1 truncate text-left">{value?.title ?? "Choose a task"}</span>
            <ChevronDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 gap-0 p-0">
          <TaskSearch
            onPick={(task) => {
              setOpen(false)
              onPick(task)
            }}
          />
        </PopoverContent>
      </Popover>
    </Field>
  )
}

function TaskSearch({ onPick }: { onPick: (task: PickedTask) => void }) {
  const { refs } = useEditorContext()
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [input])
  const found = useQuery(api.tasks.queries.pickerCandidates, { search: search || undefined, includeClosed: true, includeSubtasks: true, limit: LIMIT })
  // The last results stay while the next ones load.
  const tasks = useLastDefined(found)
  return (
    <Command shouldFilter={false} loop>
      <CommandInput value={input} onValueChange={setInput} placeholder="Search tasks…" aria-label="Search tasks" />
      <CommandList aria-busy={!found}>
        {tasks ? <CommandEmpty>No tasks found</CommandEmpty> : null}
        <CommandGroup>
          {tasks?.map((task) => {
            const status = refs.statuses.find(({ _id }) => _id === task.statusId)
            return (
              <CommandItem key={task._id} value={task._id} onSelect={() => onPick({ id: task._id, identifier: task.identifier ?? "", title: task.title })}>
                {status ? <StatusIcon icon={status.icon} color={status.color} /> : null}
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{task.identifier}</span>
                <span className="truncate">{task.title}</span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
