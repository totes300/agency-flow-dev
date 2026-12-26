"use client"

import { useEffect, useMemo, useState } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { StatusIcon } from "@/components/icons/status-icon"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { useReturnFocus } from "@/lib/hooks/use-return-focus"
import type { RefIndex, TaskRowDTO } from "@/components/task-view/row-model"
import { parentOptions, type MovingTask } from "@/components/task-detail/subtask-model"
import { useMoveTask } from "@/components/task-detail/use-move-task"

const SEARCH_DEBOUNCE_MS = 200
const PICKER_LIMIT = 50

/**
 * "Make it a sub-task of…" and "Change parent…": search the open top-level
 * tasks and move `task` under the picked one. Its own project comes first;
 * a parent in another project says that the task changes project, or why it
 * cannot. `task` = null keeps it closed.
 */
export function ParentPicker({
  task,
  index,
  isAdmin,
  onClose,
}: {
  task: MovingTask | null
  index: RefIndex
  isAdmin: boolean
  onClose: () => void
}) {
  // Still drawn while the dialog fades out.
  const shown = useLastDefined(task ?? undefined)
  const returnFocus = useReturnFocus()
  return (
    <CommandDialog
      open={task !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title="Pick a parent task"
      description="Search the open tasks and pick the one this task belongs under."
      className="sm:max-w-xl"
      {...returnFocus}
    >
      {shown ? <ParentPickerBody task={shown} index={index} isAdmin={isAdmin} onClose={onClose} /> : null}
    </CommandDialog>
  )
}

function ParentPickerBody({
  task,
  index,
  isAdmin,
  onClose,
}: {
  task: MovingTask
  index: RefIndex
  isAdmin: boolean
  onClose: () => void
}) {
  const { isAuthenticated } = useConvexAuth()
  const { moveUnder } = useMoveTask()
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => {
    const id = setTimeout(() => setSearch(input.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [input])

  const args = {
    search: search || undefined,
    excludeIds: [task._id, ...(task.parentTaskId ? [task.parentTaskId] : [])],
    limit: PICKER_LIMIT,
  }
  // Its own project is asked for separately: the general list is only the caller's tasks, or the best matches anywhere.
  const inProject = useQuery(
    api.tasks.queries.pickerCandidates,
    isAuthenticated && task.projectId ? { ...args, projectId: task.projectId } : "skip",
  )
  const anywhere = useQuery(api.tasks.queries.pickerCandidates, isAuthenticated ? args : "skip")
  const loading = anywhere === undefined || (task.projectId !== null && inProject === undefined)
  const loaded = useMemo(
    () => (loading ? undefined : { search, options: parentOptions([...(inProject ?? []), ...(anywhere ?? [])], task, isAdmin) }),
    [anywhere, inProject, isAdmin, loading, search, task],
  )
  // The last results stay while the next ones load.
  const results = useLastDefined(loaded)
  // New results start at their first task: cmdk would stay on the old row, or on none.
  const [picked, setPicked] = useState<{ search: string; id: string } | null>(null)
  const selectedId =
    picked && picked.search === results?.search ? picked.id : (results?.options.find((o) => !o.disabledReason)?.task._id ?? "")

  const projectName = (id: Id<"projects"> | null) => (id ? index.projectById.get(id)?.name : undefined)
  const projectNote = (target: TaskRowDTO) => {
    const to = projectName(target.projectId)
    if (to) return `Moves to ${to}`
    const from = projectName(task.projectId)
    return from ? `Leaves ${from}` : "Changes project"
  }

  return (
    <Command
      shouldFilter={false}
      loop
      value={selectedId}
      onValueChange={(id) => setPicked(results ? { search: results.search, id } : null)}
      onKeyDown={(e) => {
        // Enter moves the task at once: not under a result of the previous search.
        if (e.key === "Enter" && results?.search !== input.trim()) e.preventDefault()
      }}
    >
      <CommandInput value={input} onValueChange={setInput} placeholder="Search tasks…" />
      <CommandList className="max-h-[52vh]">
        {results ? <CommandEmpty>No open tasks found.</CommandEmpty> : null}
        {results && results.options.length > 0 ? (
          <CommandGroup heading={<span className="block truncate">Move “{task.title}” under</span>}>
            {results.options.map(({ task: target, changesProject, disabledReason }) => {
              const status = index.statusById.get(target.statusId)
              return (
                <CommandItem
                  key={target._id}
                  value={target._id}
                  disabled={disabledReason !== null}
                  onSelect={() => {
                    onClose()
                    void moveUnder(task, target)
                  }}
                  className="gap-2.5 py-2"
                >
                  {status ? <StatusIcon icon={status.icon} color={status.color} className="size-3.5" /> : null}
                  {target.identifier ? (
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{target.identifier}</span>
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">{target.title}</span>
                  {changesProject ? (
                    <span className="max-w-56 shrink-0 truncate text-xs text-muted-foreground">
                      {disabledReason ?? projectNote(target)}
                    </span>
                  ) : null}
                </CommandItem>
              )
            })}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  )
}
