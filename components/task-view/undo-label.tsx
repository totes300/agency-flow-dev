import { Kbd } from "@/components/ui/kbd"

/** A toast's Undo where Z does the same. */
export function UndoLabel() {
  return (
    <span className="flex items-center gap-1.5">
      Undo
      <Kbd>Z</Kbd>
    </span>
  )
}
