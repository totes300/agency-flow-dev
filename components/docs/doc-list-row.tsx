import type { ReactNode } from "react"
import Link from "next/link"

/** One line in a list of pages: icon, name, something quiet, date. */
export function DocListRow({ href, icon, name, detail, date }: { href: string; icon: ReactNode; name: string; detail?: string; date?: string }) {
  return (
    <Link href={href} className="focus-ring flex h-10 items-center gap-3 rounded-lg px-2 text-ui text-muted-foreground hover:bg-muted">
      {icon}
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{name}</span>
      {detail ? <span className="hidden w-64 shrink-0 truncate md:block">{detail}</span> : null}
      {date ? <span className="w-14 shrink-0 text-right whitespace-nowrap tabular-nums">{date}</span> : null}
    </Link>
  )
}
