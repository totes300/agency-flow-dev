"use client"

import { useMemo, useRef, useState } from "react"
import { useQuery } from "convex/react"
import { ChevronDownNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/**
 * The new task's project, optional. Finds a project by its own or its client's
 * name. After a pick the caller decides where the focus goes.
 */
export function ProjectField({
  value,
  onChange,
}: {
  value: Id<"projects"> | null
  onChange: (id: Id<"projects"> | null) => void
}) {
  const [open, setOpen] = useState(false)
  const projects = useQuery(api.projects.list, {})
  const selected = projects?.find((project) => project._id === value)

  const byClient = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof projects>>()
    for (const project of projects ?? []) {
      const group = groups.get(project.clientName)
      if (group) group.push(project)
      else groups.set(project.clientName, [project])
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b))
  }, [projects])

  const picked = useRef(false)
  const pick = (id: Id<"projects"> | null) => {
    picked.current = true
    setOpen(false)
    onChange(id)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="quiet" size="sm" className="max-w-full" aria-label={`Project: ${selected?.name ?? "none"}`}>
          <span className="truncate">{selected ? `${selected.clientName} · ${selected.name}` : "No project"}</span>
          <ChevronDownNavIcon data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64 gap-0 p-0"
        onCloseAutoFocus={(event) => {
          if (picked.current) event.preventDefault()
          picked.current = false
        }}
      >
        <Command>
          <CommandInput autoFocus placeholder="Search projects or clients" />
          <CommandList>
            <CommandEmpty>No projects found.</CommandEmpty>
            <CommandGroup>
              <CommandItem value="none" keywords={["No project"]} onSelect={() => pick(null)}>
                <span className="text-muted-foreground">No project</span>
              </CommandItem>
            </CommandGroup>
            {byClient.map(([clientName, clientProjects]) => (
              <CommandGroup key={clientName} heading={clientName}>
                {clientProjects.map((project) => (
                  <CommandItem
                    key={project._id}
                    value={project._id}
                    keywords={[project.name, clientName]}
                    onSelect={() => pick(project._id)}
                  >
                    <span className="truncate">{project.name}</span>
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
