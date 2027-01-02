"use client"

import { useRef, useState } from "react"

import { CurrencyLabel } from "@/components/currency/currency-label"
import { isTouch } from "@/components/onboarding/is-touch"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { FormPanelButton } from "@/components/ui/form-panel"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import type { Currency } from "@/convex/lib/constants"
import { searchCurrencies } from "@/lib/onboarding/currencies"

/** The currency in a `FormPanelRow`, chosen from a searchable list: those in use first. */
export function CurrencyPicker({
  id,
  labelId,
  value,
  onSelect,
  inUse,
  defaultCurrency,
  disabled,
}: {
  id: string
  /** The id of the row's label. */
  labelId: string
  /** Undefined while the workspace's own is not known yet. */
  value: Currency | undefined
  onSelect: (currency: Currency) => void
  /** Currencies of the workspace's clients (`useCurrencyRates`). */
  inUse: readonly string[]
  /** Marked "Default" in the list. */
  defaultCurrency: string | undefined
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const trigger = useRef<HTMLButtonElement>(null)

  function toggle(next: boolean) {
    setOpen(next)
    if (next) setQuery("")
  }

  const found = searchCurrencies(query)
  const used = inUse.flatMap((code) => found.find((currency) => currency === code) ?? [])
  const grouped = !query.trim() && used.length > 0

  const option = (currency: Currency) => (
    <CommandItem
      key={currency}
      value={currency}
      data-checked={currency === value}
      className="h-9 gap-2.5"
      onSelect={() => {
        onSelect(currency)
        setOpen(false)
      }}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <CurrencyLabel currency={currency} />
      </span>
      {currency === defaultCurrency ? <span className="text-xs text-muted-foreground">Default</span> : null}
    </CommandItem>
  )

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <FormPanelButton
          ref={trigger}
          id={id}
          labelId={labelId}
          disabled={disabled}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
            event.preventDefault()
            toggle(true)
          }}
        >
          {value ? <CurrencyLabel currency={value} /> : <Skeleton className="h-4 w-32" />}
        </FormPanelButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        aria-label="Currency"
        className="w-80 max-w-[calc(100vw-3rem)] gap-0 rounded-xl p-0 shadow-lg"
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
        <Command shouldFilter={false} defaultValue={value} label="Find a currency">
          <CommandInput
            aria-label="Find a currency"
            placeholder="Find a currency"
            value={query}
            onValueChange={setQuery}
            className="max-md:text-base"
          />
          <CommandList className="scrollbar-thin overscroll-contain">
            <CommandEmpty className="text-ui text-muted-foreground">No currency found</CommandEmpty>
            {grouped ? (
              <>
                <CommandGroup heading="In use">{used.map(option)}</CommandGroup>
                <CommandGroup heading="All currencies">
                  {found.filter((currency) => !used.includes(currency)).map(option)}
                </CommandGroup>
              </>
            ) : (
              <CommandGroup>{found.map(option)}</CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
