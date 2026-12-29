"use client"

import { useDroppable } from "@dnd-kit/react"
import { PlusIcon } from "lucide-react"
import { useFlow } from "@/components/workflows/flow/flow-context"
import { canMove, sameSlot, type Slot } from "@/lib/workflows/steps"
import { cn } from "@/lib/utils"

/** Between two steps: adds one there, and takes one that is dragged onto it. */
export function AddButton({ slot, isEnd = false }: { slot: Slot; isEnd?: boolean }) {
  const { steps, selection, dragged, onSelect } = useFlow()
  const takes = dragged !== null && canMove(steps, dragged, slot)
  const { ref, isDropTarget } = useDroppable({ id: `${slot.parentId}/${slot.branch}/${slot.beforeId}`, data: slot, disabled: !takes })
  const isOpen = selection?.kind === "add" && sameSlot(selection.slot, slot)
  return (
    <div className="flex flex-col items-center">
      <Line />
      <button
        ref={ref}
        type="button"
        aria-label="Add a step here"
        aria-pressed={isOpen}
        onClick={() => onSelect({ kind: "add", slot })}
        className={cn(
          "relative grid size-6 place-items-center rounded-full border bg-card text-muted-foreground transition-colors after:absolute after:-inset-2 hover:border-primary hover:text-primary focus-ring aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground",
          takes && "border-dashed border-primary text-primary",
          isDropTarget && "border-solid bg-primary text-primary-foreground",
        )}
      >
        <PlusIcon className="size-3.5" />
      </button>
      {isEnd ? null : <Line />}
    </div>
  )
}

export function Line({ className = "h-3" }: { className?: string }) {
  return <span aria-hidden="true" className={cn("w-px bg-connector", className)} />
}
