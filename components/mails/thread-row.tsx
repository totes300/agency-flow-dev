"use client"

import type { ReactNode } from "react"
import type { FunctionReturnType } from "convex/server"
import { ChevronDownIcon } from "lucide-react"
import type { api } from "@/convex/_generated/api"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { shortDate } from "@/lib/docs/dates"
import { mailSubject } from "@/lib/docs/mail"
import { writerNames } from "@/lib/docs/mail-view"

type Thread = Pick<FunctionReturnType<typeof api.docs.mail.queries.ofTask>[number], "subject" | "count" | "writers" | "lastAt">

/**
 * A thread as one line, as in a mailbox: who writes in it, the subject, a line
 * of it, the last email's date. It opens in place.
 */
export function ThreadRow({
  thread,
  line,
  lineAt,
  isOpen,
  onOpenChange,
  children,
}: {
  thread: Thread
  line: string
  /** When the email of that line came, if it is not the last one. */
  lineAt: number | null
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  children: ReactNode
}) {
  const who = writerNames(thread.writers)
  return (
    <Collapsible open={isOpen} onOpenChange={onOpenChange} className="rounded-xl bg-muted-subtle text-ui">
      <CollapsibleTrigger className="group/thread focus-ring flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl px-2.5 py-2 text-left data-[state=closed]:hover:bg-muted @lg:flex-nowrap @lg:gap-x-2.5 @lg:px-3 @lg:py-0">
        <span className="flex min-w-0 flex-1 items-baseline gap-1 @lg:w-32 @lg:flex-none">
          <span dir="auto" className="truncate">{who}</span>
          {thread.count > 1 ? <span className="shrink-0 text-xs text-muted-foreground">{thread.count}</span> : null}
        </span>
        <span className="order-last min-w-0 basis-full truncate text-muted-foreground @lg:order-none @lg:flex-1 @lg:basis-0">
          <span dir="auto" className="block truncate font-medium text-foreground @lg:mr-2 @lg:inline">{mailSubject(thread.subject)}</span>
          {isOpen ? null : (
            <>
              {lineAt === null ? null : <span className="mr-2 text-xs">{shortDate(lineAt)}</span>}
              <span dir="auto">{line}</span>
            </>
          )}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortDate(thread.lastAt)}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/thread:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-1.5 pb-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}
