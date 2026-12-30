"use client"

import { useEffect, useId, useMemo, useState, type ReactNode } from "react"
import { CheckIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { PRIORITY_LABELS, type TaskPriority } from "@/convex/tasks/model"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { UserAvatar } from "@/components/user-avatar"
import { StatusIcon } from "@/components/icons/status-icon"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { NoAssigneeNavIcon } from "@/components/icons/nav-icons"
import { DueDatePanel } from "@/components/tasks/due-date-panel"
import { MenuNote } from "@/components/tasks/assignee-options"
import { agentCheck, clearReason, splitAgents, spokenReason, staysReason } from "@/components/tasks/assignees"
import { cn } from "@/lib/utils"
import type { RefIndex, TaskRowDTO } from "@/components/task-view/row-model"
import { TodayMenu } from "@/components/task-view/today-menu"
import type { TaskActions } from "@/components/task-view/use-task-actions"
import { Dot } from "@/components/ui/dot"

/**
 * Linear-style property menus (U10): one popover, anchored to whatever opened
 * it (a row cell, the focused row for S/P/A/L, or a selection-bar button).
 * Search at the top with the shortcut key as a hint; every option carries a
 * number — with an empty search, pressing it picks the option. Status,
 * priority, work category and project close on pick; assignees and labels are
 * multi-value and stay open. The due and start dates open the existing date
 * panel (presets + calendar) in the same popover (start date: task detail),
 * "today" the people to hand the tasks to (`TodayMenu`). Category, project and due date
 * have no list shortcut (U10); they open from their row cells (slice 4b).
 */

export type PropertyMenuKind = "status" | "priority" | "assignee" | "labels" | "category" | "project" | "due" | "start" | "today"

export type PropertyMenuRequest = {
  kind: PropertyMenuKind
  taskIds: Id<"tasks">[]
  anchor: HTMLElement
}

export const PROPERTY_MENU_KEYS: Partial<Record<PropertyMenuKind, string>> = {
  status: "S",
  priority: "P",
  assignee: "A",
  labels: "L",
}

/** The date kinds open the date panel instead of an option list. */
type DateMenuKind = "due" | "start"
type OptionMenuKind = Exclude<PropertyMenuKind, DateMenuKind | "today">

function isDateKind(kind: PropertyMenuKind): kind is DateMenuKind {
  return kind === "due" || kind === "start"
}

const PLACEHOLDER: Record<OptionMenuKind, string> = {
  status: "Change status…",
  priority: "Change priority…",
  assignee: "Assign to…",
  labels: "Add labels…",
  category: "Change category…",
  project: "Move to project…",
}

const STAYS_OPEN: Record<OptionMenuKind, boolean> = {
  status: false,
  priority: false,
  assignee: true,
  labels: true,
  category: false,
  project: false,
}

type MenuOption = {
  id: string
  label: string
  icon: ReactNode
  /** Digit that picks the option with an empty search (0–9), if any. */
  shortcut: string | null
  checked: boolean
  pick: () => void
  /** Group heading (projects are listed under their client, agents under the people). */
  group?: string
  /** Why it cannot be picked now: read out on the row, and the rule that somebody stays also under the list. */
  blocked?: string | null
}

function digit(n: number): string | null {
  return n >= 0 && n <= 9 ? String(n) : null
}

function buildOptions(
  kind: OptionMenuKind,
  tasks: readonly TaskRowDTO[],
  index: RefIndex,
  actions: TaskActions,
): MenuOption[] {
  const all = (test: (t: TaskRowDTO) => boolean) => tasks.length > 0 && tasks.every(test)

  switch (kind) {
    case "status":
      return index.refs.statuses
        .filter((s) => !s.archived)
        .map((s, i) => ({
          id: s._id,
          label: s.name,
          icon: <StatusIcon icon={s.icon} color={s.color} />,
          shortcut: digit(i + 1),
          checked: all((t) => t.statusId === s._id),
          pick: () => void actions.setStatus(tasks, s._id),
        }))

    case "priority":
      return ([0, 1, 2, 3, 4] as TaskPriority[]).map((p) => ({
        id: String(p),
        label: PRIORITY_LABELS[p],
        icon: <PriorityIcon priority={p} label={false} />,
        shortcut: digit(p),
        checked: all((t) => t.priority === p),
        pick: () => void actions.setPriority(tasks, p),
      }))

    case "assignee": {
      const me = index.refs.me
      const { people, agents } = splitAgents(
        [...index.refs.members].sort((a, b) => Number(b._id === me) - Number(a._id === me) || a.name.localeCompare(b.name)),
      )
      const hasAgents = agents.length > 0
      const rule = { me, isAgent: agentCheck(agents), isAdmin: index.memberById.get(me)?.role === "admin" }
      // Blocked only when every task would refuse; a mixed selection changes what it can and says what it skipped.
      const blockedBy = (reasonOf: (ids: Id<"users">[]) => string | null) => {
        if (!hasAgents) return null
        const reasons = tasks.map((t) => reasonOf(t.assigneeIds))
        return reasons.every((r) => r !== null) ? (reasons[0] ?? null) : null
      }
      return [
        {
          id: "none",
          label: "No assignee",
          icon: <NoAssigneeNavIcon className="text-muted-foreground" />,
          shortcut: "0",
          checked: all((t) => t.assigneeIds.length === 0),
          pick: () => void actions.toggleAssignee(tasks, null, rule),
          blocked: blockedBy((ids) => clearReason(ids, rule)),
        },
        ...[...people, ...agents].map((m, i) => ({
          id: m._id,
          label: m._id === me ? `${m.name} (you)` : m.name,
          icon: <UserAvatar size="xs" name={m.name} imageUrl={m.imageUrl} isAgent={m.isAgent} />,
          shortcut: digit(i + 1),
          checked: all((t) => t.assigneeIds.includes(m._id)),
          pick: () => void actions.toggleAssignee(tasks, m._id, rule),
          group: hasAgents ? (m.isAgent ? "Agents" : "People") : undefined,
          blocked: blockedBy((ids) => staysReason(ids, m._id, rule)),
        })),
      ]
    }

    case "labels":
      return index.refs.labels
        .filter((l) => !l.archived)
        .map((l, i) => ({
          id: l._id,
          label: l.name,
          icon: <Dot hue={l.color} />,
          shortcut: digit(i + 1),
          checked: all((t) => t.labelIds.includes(l._id)),
          pick: () => void actions.toggleLabel(tasks, l._id),
        }))

    case "category":
      return [
        {
          id: "none",
          label: "No category",
          icon: <Dot tone="empty" />,
          shortcut: "0",
          checked: all((t) => !t.workCategoryId),
          pick: () => void actions.setWorkCategory(tasks, null),
        },
        ...index.refs.workCategories
          .filter((c) => !c.archived)
          .map((c, i) => ({
            id: c._id,
            label: c.name,
            icon: <Dot hue={c.color} />,
            shortcut: digit(i + 1),
            checked: all((t) => t.workCategoryId === c._id),
            pick: () => void actions.setWorkCategory(tasks, c._id),
          })),
      ]

    case "project": {
      const clientName = (clientId: Id<"clients">) => index.clientById.get(clientId)?.name ?? ""
      const projects = index.refs.projects
        .filter((p) => !p.archived)
        .sort((a, b) => clientName(a.clientId).localeCompare(clientName(b.clientId)) || a.name.localeCompare(b.name))
      return [
        {
          id: "none",
          label: "No project",
          icon: null,
          shortcut: "0",
          checked: all((t) => !t.projectId),
          pick: () => void actions.setProject(tasks, null),
        },
        ...projects.map((p, i) => ({
          id: p._id,
          label: p.name,
          icon: null,
          shortcut: digit(i + 1),
          checked: all((t) => t.projectId === p._id),
          pick: () => void actions.setProject(tasks, p._id),
          group: clientName(p.clientId) || "No client",
        })),
      ]
    }
  }
}

export function PropertyMenu({
  request,
  tasks,
  index,
  actions,
  onClose,
  onTodayPicked,
}: {
  request: PropertyMenuRequest | null
  /** The rows `request.taskIds` points at (current values drive the checkmarks). */
  tasks: readonly TaskRowDTO[]
  index: RefIndex
  actions: TaskActions
  onClose: () => void
  /** After a person was picked on "Put on Today for…"; closes the menu when absent. */
  onTodayPicked?: () => void
}) {
  // A virtual anchor follows the opener; if a pick re-renders it away (the row
  // moves to another group), the menu stays where it opened instead of jumping.
  const virtualAnchor = useMemo(() => {
    const anchor = request?.anchor
    const opened = anchor?.getBoundingClientRect() ?? new DOMRect()
    return {
      current: {
        getBoundingClientRect: () => (anchor?.isConnected ? anchor.getBoundingClientRect() : opened),
      },
    }
  }, [request])

  // The anchor is virtual, so the opener is told by hand: a control that only
  // shows where you point has to stay in sight while its menu is open.
  const opener = request?.anchor
  useEffect(() => {
    if (!opener?.matches("button")) return
    opener.setAttribute("aria-expanded", "true")
    return () => opener.removeAttribute("aria-expanded")
  }, [opener])

  return (
    <Popover open={request !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <PopoverAnchor virtualRef={virtualAnchor} />
      {request ? (
        <PopoverContent
          align={isDateKind(request.kind) ? "end" : "start"}
          className={cn("gap-0 p-0", isDateKind(request.kind) ? "w-95" : request.kind === "today" ? "w-66" : "w-64")}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            // The opener toggles the menu itself.
            if (e.target instanceof Node && request.anchor.contains(e.target)) e.preventDefault()
          }}
        >
          {isDateKind(request.kind) ? (
            <DueDatePanel
              dueDate={sharedDate(tasks, request.kind === "due" ? "dueDate" : "startDate")}
              onSelect={(date) => {
                if (request.kind === "due") void actions.setDueDate(tasks, date)
                else void actions.setStartDate(tasks, date)
                onClose()
              }}
            />
          ) : request.kind === "today" ? (
            <TodayMenu key={request.taskIds.join(",")} tasks={tasks} index={index} onPicked={onTodayPicked ?? onClose} />
          ) : (
            <PropertyMenuBody
              key={`${request.kind}:${request.taskIds.join(",")}`}
              kind={request.kind}
              options={buildOptions(request.kind, tasks, index, actions)}
              onClose={onClose}
            />
          )}
        </PopoverContent>
      ) : null}
    </Popover>
  )
}

/** The date every task shares, or null. */
function sharedDate(tasks: readonly TaskRowDTO[], field: "dueDate" | "startDate"): string | null {
  return tasks.length > 0 && tasks.every((t) => t[field] === tasks[0][field]) ? tasks[0][field] : null
}

/** Consecutive options with the same `group` share one heading (ungrouped first). */
function groupOptions(options: readonly MenuOption[]): { heading?: string; options: MenuOption[] }[] {
  const groups: { heading?: string; options: MenuOption[] }[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last && last.heading === option.group) last.options.push(option)
    else groups.push({ heading: option.group, options: [option] })
  }
  return groups
}

function PropertyMenuBody({
  kind,
  options,
  onClose,
}: {
  kind: OptionMenuKind
  options: MenuOption[]
  onClose: () => void
}) {
  const [search, setSearch] = useState("")
  const noteId = useId()
  const note = spokenReason(options.map((o) => o.blocked))

  function choose(option: MenuOption) {
    if (option.blocked) return
    option.pick()
    if (!STAYS_OPEN[kind]) onClose()
  }

  return (
    <Command>
      <div className="flex items-center gap-1 pr-2">
        <div className="min-w-0 flex-1">
          <CommandInput
            placeholder={PLACEHOLDER[kind]}
            aria-describedby={note ? noteId : undefined}
            value={search}
            onValueChange={setSearch}
            onKeyDown={(e) => {
              if (search !== "" || !/^[0-9]$/.test(e.key)) return
              const option = options.find((o) => o.shortcut === e.key)
              if (!option) return
              e.preventDefault()
              choose(option)
            }}
          />
        </div>
        {PROPERTY_MENU_KEYS[kind] ? <Kbd className="mt-1">{PROPERTY_MENU_KEYS[kind]}</Kbd> : null}
      </div>
      <CommandList>
        <CommandEmpty>No matches</CommandEmpty>
        {groupOptions(options).map((group) => (
          <CommandGroup key={group.heading ?? ""} heading={group.heading}>
            {group.options.map((option) => (
              <CommandItem
                key={option.id}
                value={`${option.label} ${option.id}`}
                // A client's name finds its projects; "People" would find everybody.
                keywords={[option.label, ...(option.group && kind === "project" ? [option.group] : [])]}
                disabled={!!option.blocked}
                onSelect={() => choose(option)}
              >
                {option.icon}
                <span className="min-w-0 truncate">{option.label}</span>
                {option.checked ? <span className="sr-only">. Selected</span> : null}
                {option.blocked ? <span className="sr-only">. {option.blocked}</span> : null}
                <CommandShortcut className="flex items-center gap-2 tracking-normal tabular-nums">
                  <CheckIcon className={cn(!option.checked && "invisible")} />
                  {option.shortcut ? <span className="w-2 text-right">{option.shortcut}</span> : null}
                </CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <MenuNote id={noteId} reason={note} />
    </Command>
  )
}
