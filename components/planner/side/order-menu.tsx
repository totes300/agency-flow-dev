"use client"

import { ChevronDownNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { isTaskOrder, TASK_ORDERS, type TaskOrder } from "@/lib/planner-side"

/** The group's name is its order: click it to change it. */
export function OrderMenu({ order, onChange }: { order: TaskOrder; onChange: (order: TaskOrder) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          title="Change order"
          // The bar is already muted, so hover goes one step darker.
          className="-ml-2.5 font-semibold hover:bg-accent aria-expanded:bg-accent"
        >
          {TASK_ORDERS.find((option) => option.value === order)?.label}
          <ChevronDownNavIcon data-icon="inline-end" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value={order} onValueChange={(value) => { if (isTaskOrder(value)) onChange(value) }}>
          {TASK_ORDERS.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
