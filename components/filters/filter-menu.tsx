"use client"

import { useMemo, useState, type ReactNode } from "react"
import { CheckIcon } from "lucide-react"

import {
  ChevronLeftNavIcon,
  ChevronRightNavIcon,
  FilterNavIcon,
  PlusNavIcon,
} from "@/components/icons/nav-icons"
import { FilterChip } from "@/components/filters/filter-chip"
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
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/**
 * The filter UI of every list (`feedback_notion_filter_pattern`): a round
 * toolbar button opens a two-step menu (pick a property, then values with
 * faceted counts), and active filters show as quiet chips that reopen their
 * value menu. Presentation only: each surface describes its properties as
 * `FilterMenuField`s over its own filter state (`facet-filter.tsx`, the task
 * view, the Planner panel).
 */

export type FilterMenuOption = {
  key: string
  label: string
  count: number
  selected: boolean
  icon?: ReactNode
}

export type FilterMenuField = {
  key: string
  label: string
  icon: ReactNode
  /** The faceted values, computed only while their menu is open. */
  options: () => readonly FilterMenuOption[]
  onSelect: (value: string) => void
  /** One value at a time: picking it closes the menu. */
  single?: boolean
}

export type ActiveFilter = {
  key: string
  label: string
  value: string
  onRemove: () => void
  /** The property whose menu the chip reopens; without it the chip can only be removed. */
  field?: FilterMenuField
}

/** Step 2 (and a chip's menu): the values of one property. */
function ValueList({
  field,
  onDone,
  onBack,
}: {
  field: FilterMenuField
  onDone: () => void
  onBack?: () => void
}) {
  const options = useMemo(() => field.options(), [field])
  return (
    <Command>
      <div className="flex items-center gap-1 pl-1">
        {onBack ? (
          <Button variant="ghost" size="icon-xs" aria-label="Back to properties" onClick={onBack}>
            <ChevronLeftNavIcon />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <CommandInput autoFocus placeholder={`${field.label}…`} />
        </div>
      </div>
      <CommandList>
        <CommandEmpty>No values in this view</CommandEmpty>
        <CommandGroup>
          {options.map((option) => (
            <CommandItem
              key={option.key}
              value={`${option.label} ${option.key}`}
              keywords={[option.label]}
              onSelect={() => {
                field.onSelect(option.key)
                if (field.single) onDone()
              }}
            >
              {option.icon}
              <span className="min-w-0 truncate">{option.label}</span>
              <CommandShortcut className="flex items-center tracking-normal tabular-nums">
                {option.selected ? (
                  <CheckIcon aria-label="Selected" className="text-foreground" />
                ) : (
                  option.count
                )}
              </CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

/** Step 1: the properties. */
function FieldList({
  fields,
  shortcut,
  onPick,
}: {
  fields: readonly FilterMenuField[]
  shortcut?: string
  onPick: (key: string) => void
}) {
  return (
    <Command>
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <CommandInput autoFocus placeholder="Filter…" />
        </div>
        {shortcut ? <Kbd className="mt-1 mr-2">{shortcut}</Kbd> : null}
      </div>
      <CommandList>
        <CommandEmpty>No matches</CommandEmpty>
        <CommandGroup>
          {fields.map((field) => (
            <CommandItem key={field.key} value={field.label} onSelect={() => onPick(field.key)}>
              {field.icon}
              <span>{field.label}</span>
              <CommandShortcut className="flex items-center">
                <ChevronRightNavIcon className="text-muted-foreground" />
              </CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

/** Both steps. Mounted per opening, so it always starts at the properties. */
function FilterMenu({
  fields,
  shortcut,
  onDone,
}: {
  fields: readonly FilterMenuField[]
  shortcut?: string
  onDone: () => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const field = fields.find((f) => f.key === picked)
  return field ? (
    <ValueList field={field} onDone={onDone} onBack={() => setPicked(null)} />
  ) : (
    <FieldList fields={fields} shortcut={shortcut} onPick={setPicked} />
  )
}

/** The round toolbar button. Uncontrolled unless `open` is given (a surface with a shortcut). */
export function FilterMenuButton({
  fields,
  label = "Filter",
  shortcut,
  open: openProp,
  onOpenChange,
}: {
  fields: readonly FilterMenuField[]
  label?: string
  shortcut?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [openState, setOpenState] = useState(false)
  const open = openProp ?? openState
  const setOpen = onOpenChange ?? setOpenState
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          shape="pill"
          variant="outline"
          size="icon-sm"
          aria-label={label}
          title={shortcut ? `${label} (${shortcut})` : label}
        >
          <FilterNavIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 gap-0 p-0">
        {open ? <FilterMenu fields={fields} shortcut={shortcut} onDone={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** The chips under a toolbar, with "+ Filter" and Clear. Hidden while empty unless `persistent`. */
export function FilterChipRow({
  filters,
  fields,
  onClear,
  persistent = false,
  inline = false,
  className,
}: {
  filters: readonly ActiveFilter[]
  fields: readonly FilterMenuField[]
  /** Leave it out when there is nothing to clear (only a default filter is on). */
  onClear?: () => void
  /** Keep "+ Filter" visible without filters, where no toolbar button opens the menu. */
  persistent?: boolean
  /** Only the chips, for a place inside the toolbar, which has the Filter button. */
  inline?: boolean
  className?: string
}) {
  const [adding, setAdding] = useState(false)
  if (filters.length === 0 && !persistent) return null
  const chips = filters.map(({ key, label, value, onRemove, field }) => (
    <FilterChip key={key} label={label} value={value} onRemove={onRemove}>
      {field ? (close) => <ValueList field={field} onDone={close} /> : undefined}
    </FilterChip>
  ))
  if (inline) return <div className={cn("flex min-w-0 items-center gap-1.5", className)}>{chips}</div>
  return (
    <div className={cn("flex shrink-0 flex-wrap items-center gap-1.5 px-3 pb-2.5", className)}>
      {chips}
      <Popover open={adding} onOpenChange={setAdding}>
        <PopoverTrigger asChild>
          <Button variant="quiet" size="sm">
            <PlusNavIcon data-icon="inline-start" />
            Filter
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 gap-0 p-0">
          {adding ? <FilterMenu fields={fields} onDone={() => setAdding(false)} /> : null}
        </PopoverContent>
      </Popover>
      {onClear ? (
        <Button variant="quiet" size="sm" className="ml-auto" onClick={onClear}>
          Clear
        </Button>
      ) : null}
    </div>
  )
}
