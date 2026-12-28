import type { ReactNode } from "react"
import Link from "next/link"
import { cn } from "@/lib/utils"

/** One line in a list of pages: icon, name, something quiet, date. */
export function DocListRow({
  href,
  icon,
  name,
  note,
  detail,
  date,
  action,
}: {
  href: string
  icon: ReactNode
  name: string
  /** A second, muted line under the name. */
  note?: string
  detail?: string
  date?: string
  /** A button of the row, always visible. Null keeps its place empty. */
  action?: ReactNode
}) {
  const link = (
    <Link
      href={href}
      className={cn(
        "focus-ring flex items-center gap-3 rounded-lg px-2 text-ui text-muted-foreground",
        note === undefined ? "h-10" : "h-13",
        action === undefined ? "hover:bg-muted" : "min-w-0 flex-1",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{name}</span>
        {note ? <span className="block truncate">{note}</span> : null}
      </span>
      {detail ? <span className={cn("hidden shrink-0 truncate", note === undefined ? "w-64 md:block" : "w-24 text-right lg:block")}>{detail}</span> : null}
      {date ? <span className={cn("w-14 shrink-0 text-right whitespace-nowrap tabular-nums", note !== undefined && "max-md:hidden")}>{date}</span> : null}
    </Link>
  )
  if (action === undefined) return link
  return (
    <div className="flex items-center rounded-lg pr-1 hover:bg-muted">
      {link}
      <div className="flex w-10 shrink-0 justify-end sm:w-24">{action}</div>
    </div>
  )
}
