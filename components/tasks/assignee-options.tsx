"use client"

import type { Id } from "@/convex/_generated/dataModel"
import { CommandGroup, CommandItem } from "@/components/ui/command"
import { UserAvatar } from "@/components/user-avatar"
import { agentCheck, splitAgents, spokenReason, staysReason, toggledAssignees } from "@/components/tasks/assignees"

export type AssignableMember = { _id: Id<"users">; name: string; imageUrl?: string | null; isAgent?: boolean }

/** Why somebody has to stay on the task: one quiet line under the list. */
export function MenuNote({ id, reason }: { id?: string; reason: string | null }) {
  if (!reason) return null
  return <p id={id} className="border-t border-border-subtle px-3 py-2 text-xs text-muted-foreground">{reason}</p>
}

/**
 * The rows of `AssigneePicker`, for a task that does not exist yet: people,
 * then agents. Without agents it is one plain list.
 */
export function AssigneeOptions({
  members,
  value,
  onChange,
  me,
}: {
  members: readonly AssignableMember[]
  value: readonly Id<"users">[]
  onChange: (ids: Id<"users">[]) => void
  /** Who assigns: added when only an agent is picked. */
  me?: Id<"users"> | null
}) {
  const { people, agents } = splitAgents(members)
  // Whoever writes a new task chooses everyone on it, so the admin's rule holds for all.
  const rule = { me, isAgent: agentCheck(members), isAdmin: true }
  const rows = (list: readonly AssignableMember[]) =>
    list.map((m) => {
      const reason = staysReason(value, m._id, rule)
      return (
        <CommandItem
          key={m._id}
          // Tells an agent from a person of the same name.
          value={m.isAgent ? `${m.name} agent` : m.name}
          data-checked={value.includes(m._id)}
          disabled={reason !== null}
          onSelect={() => onChange(toggledAssignees(value, m._id, rule))}
        >
          <UserAvatar size="xs" name={m.name} imageUrl={m.imageUrl} isAgent={m.isAgent} />
          <span className="truncate">{m.name}</span>
          {value.includes(m._id) ? <span className="sr-only">, assigned{reason ? `. ${reason}` : ""}</span> : null}
        </CommandItem>
      )
    })

  if (agents.length === 0) return <CommandGroup>{rows(people)}</CommandGroup>
  return (
    <>
      <CommandGroup heading="People">{rows(people)}</CommandGroup>
      <CommandGroup heading="Agents">{rows(agents)}</CommandGroup>
    </>
  )
}

/** The line under the rows, outside the scrolling list. */
export function AssigneeOptionsNote({ members, value }: { members: readonly AssignableMember[]; value: readonly Id<"users">[] }) {
  const rule = { me: null, isAgent: agentCheck(members), isAdmin: true }
  return <MenuNote reason={spokenReason(value.map((id) => staysReason(value, id, rule)))} />
}
