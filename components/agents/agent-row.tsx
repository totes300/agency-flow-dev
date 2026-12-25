import type { ReactNode } from "react"

/** A white box of rows, used by the Agents list and an agent's own page. */
export function AgentBox({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl border bg-card">{children}</div>
}

/** One line of what, one of explanation, and the value or action on the right (below on a phone). */
export function AgentRow({
  leading,
  title,
  description,
  children,
}: {
  leading?: ReactNode
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
      {leading}
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">{title}</div>
        {description ? <p className="text-xs break-words text-muted-foreground">{description}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 items-center gap-2 text-ui text-muted-foreground">{children}</div> : null}
    </div>
  )
}
