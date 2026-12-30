"use client"

import { useRef, useState, type ReactNode } from "react"
import { isTouch } from "@/components/onboarding/is-touch"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { FloatingFieldButton, FloatingFieldMessage } from "@/components/ui/floating-field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/** A field that opens a searchable list: the currency and the timezone. */
export function PickerField<Value extends string>({
  id,
  label,
  value,
  error,
  searchLabel,
  search,
  renderOption,
  onSelect,
  align = "start",
  defaultOpen = false,
  children,
}: {
  id: string
  label: string
  value: Value
  error?: string
  searchLabel: string
  /** What the list holds for a search; everything worth offering for an empty one. */
  search: (query: string) => Value[]
  renderOption: (value: Value) => ReactNode
  onSelect: (value: Value) => void
  /** The side of the field the list keeps to. */
  align?: "start" | "end"
  defaultOpen?: boolean
  /** What is chosen now. */
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [query, setQuery] = useState("")
  const trigger = useRef<HTMLButtonElement>(null)

  function toggle(next: boolean) {
    setOpen(next)
    if (next) setQuery("")
  }

  return (
    <div className="min-w-0">
      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger asChild>
          <FloatingFieldButton
            ref={trigger}
            id={id}
            label={label}
            valueKey={value}
            error={error}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
              event.preventDefault()
              toggle(true)
            }}
          >
            {children}
          </FloatingFieldButton>
        </PopoverTrigger>
        <PopoverContent
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className="w-69 gap-0 rounded-xl p-0 shadow-lg"
          // On a touch screen the keyboard would cover the list; the search is one tap away.
          onOpenAutoFocus={(event) => {
            if (isTouch()) event.preventDefault()
          }}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return
            // On to the next field, as from a closed one.
            event.stopPropagation()
            trigger.current?.focus()
            setOpen(false)
          }}
        >
          <Command shouldFilter={false} defaultValue={value} label={searchLabel} className="pb-0">
            <CommandInput
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onValueChange={setQuery}
              className="max-[921px]:text-base"
            />
            <CommandList className="scrollbar-thin max-h-58 overscroll-contain">
              <CommandEmpty className="px-2.5 text-ui wrap-anywhere text-muted-foreground">{`Nothing matches “${query}”`}</CommandEmpty>
              <CommandGroup>
                {search(query).map((option) => (
                  <CommandItem
                    key={option}
                    value={option}
                    data-checked={option === value}
                    className="h-9 gap-2.5 *:[svg]:text-primary data-selected:*:[svg]:text-primary data-[checked=true]:font-medium"
                    onSelect={() => {
                      onSelect(option)
                      setOpen(false)
                    }}
                  >
                    {renderOption(option)}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <FloatingFieldMessage id={id} error={error} />
    </div>
  )
}
