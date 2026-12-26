"use client"

import { useMemo, useState } from "react"
import { ChevronDownIcon, UsersIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Option } from "@/components/ui/option"
import { UserAvatar } from "@/components/user-avatar"
import type { Id } from "@/convex/_generated/dataModel"

export type Member = {
  _id: Id<"users">
  name: string
  imageUrl: string | undefined
  role: "admin" | "member"
}

/**
 * Multi-select people filter (searchable popover). Shared by Workday and
 * Planner — empty selection means "all members", never a blank grid.
 */
export function MemberFilter({
  members,
  selectedIds,
  onChange,
}: {
  members: Member[]
  selectedIds: Id<"users">[]
  onChange: (ids: Id<"users">[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")

  const selectedSet = useMemo(
    () => new Set(selectedIds.map((id) => id.toString())),
    [selectedIds],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return members
    return members.filter((m) => m.name.toLowerCase().includes(q))
  }, [members, search])

  const label = useMemo(() => {
    if (selectedIds.length === 0) return "All members"
    if (selectedIds.length === 1) {
      const single = members.find(
        (m) => m._id.toString() === selectedIds[0].toString(),
      )
      return single?.name ?? "1 member"
    }
    return `${selectedIds.length} of ${members.length} members`
  }, [members, selectedIds])

  function toggle(id: Id<"users">) {
    const key = id.toString()
    const next = selectedSet.has(key)
      ? selectedIds.filter((x) => x.toString() !== key)
      : [...selectedIds, id]
    onChange(next)
  }

  function selectAll() {
    onChange(members.map((m) => m._id))
  }

  function clear() {
    // Empty selection is treated as "all members" — never a literal blank grid.
    onChange([])
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch("")
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          <UsersIcon className="text-muted-foreground" />
          {label}
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-70 p-0">
        <div className="border-b border-border p-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search members…"
            aria-label="Search members"
            inputSize="sm"
            autoFocus
          />
        </div>

        <div className="max-h-70 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No matches
            </div>
          ) : (
            filtered.map((m) => {
              const checked = selectedSet.has(m._id.toString())
              return (
                <Option
                  key={m._id}
                  check
                  selected={checked}
                  aria-pressed={checked}
                  onClick={() => toggle(m._id)}
                >
                  <UserAvatar size="xs" name={m.name} imageUrl={m.imageUrl} />
                  <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                    <span className="truncate text-ui text-foreground">
                      {m.name}
                    </span>
                    <span className="shrink-0 text-2xs capitalize text-muted-foreground">
                      {m.role}
                    </span>
                  </div>
                </Option>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-2 py-1.5 text-xs">
          <Button
            type="button"
            onClick={selectAll}
            variant="quiet"
            size="xs"
          >
            Select all
          </Button>
          <Button
            type="button"
            onClick={clear}
            variant="quiet"
            size="xs"
          >
            Clear
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
