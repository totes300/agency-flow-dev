"use client"

import type { ReactNode } from "react"
import { DisplayNavIcon, FilterNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

type Option = { id: string; name: string }

/** Stays open, so several can be ticked in a row. */
function CheckItem({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <DropdownMenuCheckboxItem checked={checked} onCheckedChange={onToggle} onSelect={(event) => event.preventDefault()}>
      <span className="truncate">{children}</span>
    </DropdownMenuCheckboxItem>
  )
}

function IconMenu({
  label,
  icon,
  isOn = false,
  children,
}: {
  label: string
  icon: ReactNode
  /** A dot on the button: something is left out of the board. */
  isOn?: boolean
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          shape="pill"
          variant="outline"
          size="icon-sm"
          aria-label={isOn ? `${label}, on` : label}
          title={label}
          className="relative"
        >
          {icon}
          {isOn ? <Dot tone="primary" className="absolute top-0 right-0" /> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function FilterMenu({
  categories,
  categoryIds,
  onToggleCategory,
  people,
  isPersonShown,
  onTogglePerson,
}: {
  categories: readonly Option[]
  categoryIds: ReadonlySet<string>
  onToggleCategory: (id: string) => void
  people: readonly Option[]
  isPersonShown: (id: string) => boolean
  onTogglePerson: (id: string) => void
}) {
  const isOn = categoryIds.size > 0 || people.some(({ id }) => !isPersonShown(id))
  return (
    <IconMenu label="Filter" icon={<FilterNavIcon />} isOn={isOn}>
      {categories.length > 0 ? (
        <DropdownMenuGroup>
          <DropdownMenuLabel>Category</DropdownMenuLabel>
          {categories.map(({ id, name }) => (
            <CheckItem key={id} checked={categoryIds.has(id)} onToggle={() => onToggleCategory(id)}>
              {name}
            </CheckItem>
          ))}
        </DropdownMenuGroup>
      ) : null}
      <DropdownMenuGroup>
        <DropdownMenuLabel>People</DropdownMenuLabel>
        {people.map(({ id, name }) => (
          <CheckItem key={id} checked={isPersonShown(id)} onToggle={() => onTogglePerson(id)}>
            {name}
          </CheckItem>
        ))}
      </DropdownMenuGroup>
    </IconMenu>
  )
}

export function DisplayMenu({
  weekends,
  onWeekendsChange,
  onlyHours,
  onOnlyHoursChange,
}: {
  weekends: boolean
  onWeekendsChange: (weekends: boolean) => void
  /** Everybody is folded to one number a day. */
  onlyHours: boolean
  onOnlyHoursChange: (onlyHours: boolean) => void
}) {
  return (
    <IconMenu label="Display" icon={<DisplayNavIcon />}>
      <CheckItem checked={weekends} onToggle={() => onWeekendsChange(!weekends)}>
        Show weekends
      </CheckItem>
      <CheckItem checked={onlyHours} onToggle={() => onOnlyHoursChange(!onlyHours)}>
        Only daily hours
      </CheckItem>
    </IconMenu>
  )
}
