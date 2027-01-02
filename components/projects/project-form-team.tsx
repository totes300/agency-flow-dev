"use client"

import { useState } from "react"
import type { FunctionReturnType } from "convex/server"

import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { FormPanelButton, FormPanelRow } from "@/components/ui/form-panel"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { UserAvatar } from "@/components/user-avatar"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { fold } from "@/lib/fold"
import { cn } from "@/lib/utils"

type Member = FunctionReturnType<typeof api.orgMembers.listOrgMembers>[number]

/** Above this many, one button for each person no longer fits in a row. */
const MAX_BUTTONS = 8

type ProjectFormTeamProps = {
  members: readonly Member[] | undefined
  value: readonly Id<"users">[]
  onChange: (team: Id<"users">[]) => void
}

/** Who works on the project: a row of a `FormPanel`. */
export function ProjectFormTeam({ members, value, onChange }: ProjectFormTeamProps) {
  const toggle = (id: Id<"users">) =>
    onChange(value.includes(id) ? value.filter((other) => other !== id) : [...value, id])

  return (
    <FormPanelRow label="Team" labelId="project-team-label">
      {members === undefined ? (
        <Skeleton className="ml-2 h-4 w-32" />
      ) : members.length > MAX_BUTTONS ? (
        <TeamPicker members={members} value={value} onToggle={toggle} />
      ) : (
        <div role="group" aria-labelledby="project-team-label" className="flex min-w-0 flex-1 flex-wrap gap-1 py-2 pl-1">
          {members.map((member) => {
            const isOn = value.includes(member._id)
            return (
              <Button
                key={member._id}
                type="button"
                variant="quiet"
                size="sm"
                shape="pill"
                aria-pressed={isOn}
                title={member.name}
                className="max-w-full gap-1.5 pr-2.5 pl-0.5 font-normal max-sm:pr-0.5"
                onClick={() => toggle(member._id)}
              >
                <span aria-hidden className={cn("flex transition-opacity", !isOn && "opacity-50")}>
                  <UserAvatar name={member.name} imageUrl={member.imageUrl} size="sm" />
                </span>
                <span className="truncate max-sm:sr-only">{member.name}</span>
              </Button>
            )
          })}
        </div>
      )}
    </FormPanelRow>
  )
}

function TeamPicker({
  members,
  value,
  onToggle,
}: {
  members: readonly Member[]
  value: readonly Id<"users">[]
  onToggle: (id: Id<"users">) => void
}) {
  const [open, setOpen] = useState(false)
  const names = members.filter((member) => value.includes(member._id)).map((member) => member.name)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FormPanelButton id="project-team" labelId="project-team-label">
          <span className={cn("min-w-0 truncate", names.length === 0 && "text-muted-foreground")}>
            {names.join(", ") || "Choose people"}
          </span>
        </FormPanelButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        aria-label="Team"
        className="w-80 max-w-[calc(100vw-3rem)] gap-0 rounded-xl p-0 shadow-lg"
      >
        <Command
          label="Find a person"
          filter={(_id, search, keywords) => (fold(keywords?.join(" ") ?? "").includes(fold(search.trim())) ? 1 : 0)}
        >
          <CommandInput aria-label="Find a person" placeholder="Find a person" className="max-md:text-base" />
          <CommandList className="scrollbar-thin overscroll-contain">
            <CommandEmpty className="text-ui text-muted-foreground">Nobody found</CommandEmpty>
            <CommandGroup>
              {members.map((member) => {
                const isOn = value.includes(member._id)
                return (
                  <CommandItem
                    key={member._id}
                    value={member._id}
                    keywords={[member.name]}
                    data-checked={isOn}
                    className="h-9 gap-2.5"
                    onSelect={() => onToggle(member._id)}
                  >
                    <span aria-hidden className="flex">
                      <UserAvatar name={member.name} imageUrl={member.imageUrl} size="sm" />
                    </span>
                    <span className="min-w-0 truncate">{member.name}</span>
                    {isOn ? <span className="sr-only">, on the team</span> : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
