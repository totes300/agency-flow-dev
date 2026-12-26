import type { ReactNode } from "react"
import { GROUP_BAR_CLASS } from "@/components/task-view/group-header"
import { cn } from "@/lib/utils"

/** The app's grey group bar for the narrow panel. Stays on top while its rows scroll away under it. */
export function ListGroupBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky top-0 z-1 bg-background pb-0.5">
      <div className={cn(GROUP_BAR_CLASS, "px-2.5")}>{children}</div>
    </div>
  )
}

/** The number next to a group's name. */
export function ListGroupNote({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <span title={title} className="shrink-0 font-normal text-muted-foreground tabular-nums">
      {children}
    </span>
  )
}
