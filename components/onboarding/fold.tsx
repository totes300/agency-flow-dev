import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Something that opens in place. Closed, it is out of reach for the keyboard and a screen reader too. */
export function Fold({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={cn(
        "grid min-w-0 transition-[grid-template-rows,opacity] duration-220 ease-snap motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div
        className={cn(
          "min-h-0 min-w-0",
          // Open and settled, a focus ring may reach over the edge.
          open ? "overflow-visible transition-[overflow] delay-200 duration-0 transition-discrete" : "overflow-hidden",
        )}
      >
        {children}
      </div>
    </div>
  )
}

/** A button and what it opens take the same place, one at a time. */
export function FoldSwap({ open, closed, children }: { open: boolean; closed: ReactNode; children: ReactNode }) {
  return (
    <div className="grid *:col-start-1 *:row-start-1">
      <Fold open={!open}>{closed}</Fold>
      <Fold open={open}>{children}</Fold>
    </div>
  )
}
