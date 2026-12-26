"use client"

import { useConvexAuth, useQuery } from "convex/react"
import { DollarSignIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { CategoryBadge } from "@/components/category-badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/**
 * The billing category of a time entry (it decides the rate), as a tag that
 * opens a menu. Used while logging time and on an entry the timer just saved.
 */
export function EntryCategoryMenu({
  value,
  onChange,
  hint,
  onCloseAutoFocus,
}: {
  value: Id<"workCategories"> | undefined
  onChange: (id: Id<"workCategories">) => void
  /** A line above the choices, e.g. where the prefilled one comes from. */
  hint?: string
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { isAuthenticated } = useConvexAuth()
  // Archived ones too: a member default or an old task may still point at one, and its tag has to show.
  const categories = useQuery(api.workCategories.list, isAuthenticated ? { includeArchived: true } : "skip")
  const selected = categories?.find((c) => c._id === value)

  if (categories === undefined) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="quiet"
          size="xs"
          title={hint}
          aria-label={`Category: ${selected?.name ?? "none"}`}
          className="min-w-0 shrink px-1"
        >
          {selected ? <CategoryBadge name={selected.name} color={selected.color} /> : "No category"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56" onCloseAutoFocus={onCloseAutoFocus}>
        {hint ? <DropdownMenuLabel>{hint}</DropdownMenuLabel> : null}
        <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(id) => onChange(id as Id<"workCategories">)}>
          {categories
            .filter((c) => !c.archivedAt)
            .map((c) => (
              <DropdownMenuRadioItem key={c._id} value={c._id}>
                <CategoryBadge name={c.name} color={c.color} />
              </DropdownMenuRadioItem>
            ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Whether the entry is billed. Only shown on tasks that are billable at all. */
export function EntryBillableToggle({ value, onChange }: { value: boolean; onChange: (billable: boolean) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="quiet"
          size="icon-xs"
          aria-label="Billable"
          aria-pressed={value}
          onClick={() => onChange(!value)}
        >
          <DollarSignIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{value ? "Billable" : "Not billable"}</TooltipContent>
    </Tooltip>
  )
}
