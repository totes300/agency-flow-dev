"use client"

import { PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Shared "+ Add task…" pill button used across task views. */
export function InlineAddButton({ onClick, label = "Add task..." }: { onClick: () => void; label?: string }) {
  return (
    <div className="py-1.5">
      <Button
        type="button"
        onClick={onClick}
        variant="quiet"
        size="sm"
      >
        <PlusIcon />
        {label}
      </Button>
    </div>
  )
}
