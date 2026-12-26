"use client"

import { CheckNavIcon, FilterNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { Dot } from "@/components/ui/dot"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ClientOption } from "@/lib/planner-side"
import { ClientSquare } from "./client-square"

/** The list's own filter: which clients. The dot on the button says it is on. */
export function ClientFilter({
  options,
  selected,
  onChange,
}: {
  options: readonly ClientOption[]
  selected: readonly string[]
  onChange: (ids: string[]) => void
}) {
  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id])

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          shape="pill"
          variant="outline"
          size="icon-sm"
          aria-label={selected.length > 0 ? "Filter tasks, on" : "Filter tasks"}
          title="Filter tasks"
          className="relative"
        >
          <FilterNavIcon />
          {selected.length > 0 ? <Dot tone="primary" className="absolute top-0 right-0" /> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 gap-0 p-0">
        <Command>
          <CommandInput autoFocus placeholder="Client…" />
          <CommandList>
            <CommandEmpty>No clients.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  keywords={[option.name]}
                  onSelect={() => toggle(option.id)}
                >
                  <ClientSquare color={option.color} />
                  <span className="min-w-0 truncate">{option.name}</span>
                  <CommandShortcut className="flex items-center tracking-normal tabular-nums">
                    {selected.includes(option.id) ? (
                      <CheckNavIcon role="img" aria-label="Selected" className="text-foreground" />
                    ) : (
                      option.count
                    )}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
