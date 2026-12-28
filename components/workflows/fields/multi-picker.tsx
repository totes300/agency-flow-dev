"use client"

import { useState, type ReactNode } from "react"
import { ChevronDownIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export type PickerOption = { value: string; label: string; icon?: ReactNode }
export type PickerGroup = { heading?: string; options: readonly PickerOption[] }

/** A field that holds several values of a list. */
export function MultiPicker({
  id,
  label,
  placeholder,
  groups,
  values,
  onChange,
}: {
  id?: string
  label: string
  placeholder: string
  groups: readonly PickerGroup[]
  values: readonly string[]
  onChange: (values: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const options = groups.flatMap((group) => group.options)
  // A value whose record is gone stays visible, or nobody could take it out.
  const chosen = values.map((value) => options.find((option) => option.value === value) ?? { value, label: "Something deleted" })
  const gone = chosen.filter((option) => !options.some(({ value }) => value === option.value))
  const toggle = (value: string) => onChange(values.includes(value) ? values.filter((v) => v !== value) : [...values, value])

  const shown = chosen.map((option) => option.label).join(", ")
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="field"
          size="lg"
          className="w-full min-w-0 justify-start"
          data-placeholder={chosen.length === 0 ? "" : undefined}
          aria-label={`${label}: ${shown || placeholder}`}
        >
          {chosen.length === 1 && "icon" in chosen[0] ? chosen[0].icon : null}
          <span className="min-w-0 flex-1 truncate text-left">{shown || placeholder}</span>
          <ChevronDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-60 gap-0 p-0">
        <Command>
          <CommandInput placeholder={`${label}…`} aria-label={`Search ${label.toLowerCase()}`} />
          <CommandList>
            <CommandEmpty>No matches</CommandEmpty>
            {[...(gone.length > 0 ? [{ heading: "Deleted", options: gone }] : []), ...groups].map((group, i) =>
              group.options.length > 0 ? (
                <CommandGroup key={group.heading ?? i} heading={group.heading}>
                  {group.options.map((option) => (
                    <CommandItem
                      key={option.value}
                      value={option.value}
                      keywords={[option.label, group.heading ?? ""]}
                      data-checked={values.includes(option.value)}
                      onSelect={() => toggle(option.value)}
                    >
                      {option.icon}
                      <span className="truncate">{option.label}</span>
                      {values.includes(option.value) ? <span className="sr-only">, selected</span> : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null,
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
