"use client"

import { useState } from "react"
import type { StatusIcon as StatusIconShape } from "@/convex/tasks/model"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandGroup,
  CommandEmpty,
} from "@/components/ui/command"
import { StatusIcon } from "@/components/icons/status-icon"
import { CategoryBadge } from "@/components/category-badge"
import { UserAvatar } from "@/components/user-avatar"
import { AssigneeOptions, AssigneeOptionsNote, type AssignableMember } from "@/components/tasks/assignee-options"
import { assigneeSummary } from "@/components/tasks/assignees"
import { firstName, formatShortDate, getClientDisplayName } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  FolderIcon,
  ChevronDownIcon,
  UserIcon,
  TagIcon,
  CheckIcon,
  CalendarIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { DueDatePanel } from "@/components/tasks/due-date-panel"
import type { Id } from "@/convex/_generated/dataModel"

/**
 * The task-draft property pickers — the app's ONE visual language for
 * editing a not-yet-created task (property pills opening Command popovers).
 * Extracted from `task-form-modal.tsx` when the agent proposal cards became
 * the second surface with the same interaction (repo rule: same interaction
 * = shared component, immediately). Every consumer passes its own option
 * lists; there is no data dependency here.
 */

/** "Client · Project" trigger label, honoring the client's prefix setting. */
export function projectPickerLabel(project: {
  name: string
  clientName?: string
  clientPrefix?: string
  clientUsePrefix?: boolean
}): string {
  if (!project.clientName) return project.name
  const client = getClientDisplayName({
    name: project.clientName,
    prefix: project.clientPrefix,
    usePrefix: project.clientUsePrefix,
  })
  return `${client} · ${project.name}`
}

export function ProjectPicker({
  projects,
  value,
  onChange,
  selectedLabel,
  field = false,
  id,
  "aria-invalid": ariaInvalid,
}: {
  projects: Array<{ _id: Id<"projects">; name: string; clientName: string }>
  value: Id<"projects"> | undefined
  onChange: (id: Id<"projects"> | undefined) => void
  selectedLabel?: string
  /** A full-width trigger, for a form with labelled fields. */
  field?: boolean
  id?: string
  "aria-invalid"?: boolean
}) {
  const [open, setOpen] = useState(false)

  // Group by client
  const grouped = new Map<string, typeof projects>()
  for (const p of projects) {
    if (!grouped.has(p.clientName)) grouped.set(p.clientName, [])
    grouped.get(p.clientName)!.push(p)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          aria-invalid={ariaInvalid}
          variant={field ? "field" : "outline"}
          size={field ? "lg" : "sm"}
          data-placeholder={field && !selectedLabel ? "" : undefined}
          className={field ? "w-full min-w-0 justify-start" : undefined}
        >
          <FolderIcon className="text-muted-foreground" />
          {field ? <span className="min-w-0 flex-1 truncate text-left">{selectedLabel ?? "Select project..."}</span> : (selectedLabel ?? "Select project...")}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search project..." />
          <CommandList>
            <CommandEmpty>No projects.</CommandEmpty>
            <CommandGroup>
              <CommandItem onSelect={() => { onChange(undefined); setOpen(false) }}>
                <span className="text-muted-foreground">None</span>
              </CommandItem>
            </CommandGroup>
            {[...grouped.entries()].map(([client, clientProjects]) => (
              <CommandGroup key={client} heading={client}>
                {clientProjects.map((p) => (
                  <CommandItem key={p._id} onSelect={() => { onChange(p._id); setOpen(false) }}>
                    {p.name}
                    {value === p._id && <CheckIcon className="ml-auto" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

type StatusOption = { _id: Id<"statuses">; name: string; color: string; icon: StatusIconShape }

/** Status pill: the status icon (category + position, §4.1) and name. */
export function StatusPicker({
  statuses,
  value,
  onChange,
  selected,
  placeholder,
}: {
  statuses: StatusOption[]
  value: Id<"statuses"> | undefined
  onChange: (id: Id<"statuses">) => void
  selected: StatusOption | undefined
  /** Shown muted while nothing is picked: the status the server will use. */
  placeholder?: StatusOption
}) {
  const [open, setOpen] = useState(false)
  const shown = selected ?? placeholder

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          {shown ? (
            <>
              <StatusIcon icon={shown.icon} color={shown.color} size={12} />
              <span className={selected ? "text-foreground" : "text-muted-foreground"}>{shown.name}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Status</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          <CommandInput placeholder="Change status..." />
          <CommandList>
            <CommandEmpty>No statuses.</CommandEmpty>
            <CommandGroup>
              {statuses.map((s) => (
                <CommandItem key={s._id} value={s.name} onSelect={() => { onChange(s._id); setOpen(false) }} className="px-2 py-1.5">
                  <StatusIcon icon={s.icon} color={s.color} size={14} />
                  <span className="truncate text-xs">{s.name}</span>
                  {value === s._id && <CheckIcon className="ml-auto text-muted-foreground" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function AssigneePicker({
  members,
  value,
  onChange,
  selected,
  quiet = false,
  field = false,
  id,
  me,
  onCloseAutoFocus,
}: {
  members: AssignableMember[]
  value: Id<"users">[]
  onChange: (ids: Id<"users">[]) => void
  /** People first (`peopleFirst`). */
  selected: AssignableMember[]
  /** Who assigns: added when only an agent is picked. */
  me?: Id<"users"> | null
  /** A borderless muted trigger with everyone's photo (the sub-task composer). */
  quiet?: boolean
  /** A full-width trigger, for a form with labelled fields. */
  field?: boolean
  id?: string
  onCloseAutoFocus?: (event: Event) => void
}) {
  const [open, setOpen] = useState(false)
  const withAgent = selected.some((m) => m.isAgent)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant={field ? "field" : quiet ? "quiet" : "dashed"}
          size={field ? "lg" : "sm"}
          data-placeholder={field && selected.length === 0 ? "" : undefined}
          className={cn("min-w-0 font-normal", field && "w-full justify-start")}
        >
          {selected.length > 0 ? (
            <>
              {selected.slice(0, quiet ? 3 : 1).map((m) => (
                <UserAvatar key={m._id} size="xs" name={m.name} imageUrl={m.imageUrl} isAgent={m.isAgent} className="not-first:-ml-1.5" />
              ))}
              <span className={cn("truncate", !quiet && "font-medium text-foreground")}>
                {withAgent ? assigneeSummary(selected, 1) : quiet && selected.length === 2
                  ? selected.map((m) => firstName(m.name)).join(", ")
                  : `${firstName(selected[0].name)}${selected.length > 1 ? ` +${selected.length - 1}` : ""}`}
              </span>
            </>
          ) : (
            <>
              <UserIcon />
              {field ? "No one" : "Assignee"}
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start" onCloseAutoFocus={onCloseAutoFocus}>
        <Command>
          <CommandInput placeholder="Search..." />
          <CommandList>
            <CommandEmpty>No members.</CommandEmpty>
            <AssigneeOptions members={members} value={value} onChange={onChange} me={me} />
          </CommandList>
          <AssigneeOptionsNote members={members} value={value} />
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** A quiet due date for a task that does not exist yet: the date panel of every other task surface. */
export function DueDatePicker({
  value,
  onChange,
  onCloseAutoFocus,
}: {
  value: string | undefined // YYYY-MM-DD
  onChange: (date: string | undefined) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="quiet" size="sm" className="font-normal" aria-label={value ? `Due ${formatShortDate(value)}` : undefined}>
          <CalendarIcon />
          {value ? formatShortDate(value) : "Due date"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-95 gap-0 p-0" align="start" onCloseAutoFocus={onCloseAutoFocus}>
        <DueDatePanel
          dueDate={value ?? null}
          onSelect={(date) => {
            onChange(date ?? undefined)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function CategoryPicker({
  categories,
  value,
  onChange,
  selected,
}: {
  categories: Array<{ _id: Id<"workCategories">; name: string; color: string }>
  value: Id<"workCategories"> | undefined
  onChange: (id: Id<"workCategories"> | undefined) => void
  selected: { name: string; color: string } | undefined
}) {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="dashed" size="sm">
          {selected ? (
            <CategoryBadge name={selected.name} color={selected.color} className="text-2xs" />
          ) : (
            <>
              <TagIcon />
              Category
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          <CommandList>
            <CommandGroup>
              <CommandItem onSelect={() => { onChange(undefined); setOpen(false) }} className="px-2 py-1.5">
                <span className="text-muted-foreground text-xs">None</span>
              </CommandItem>
              {categories.map((c) => (
                  <CommandItem key={c._id} onSelect={() => { onChange(c._id); setOpen(false) }} className="px-2 py-1.5">
                    <CategoryBadge name={c.name} color={c.color} />
                    {value === c._id && <CheckIcon className="ml-auto text-muted-foreground" />}
                  </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
