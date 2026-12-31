"use client"

import { useRef } from "react"
import { usePaginatedQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocIcon } from "@/components/docs/doc-icon"
import { MailParts } from "@/components/docs/mail-parts"
import type { PageTasks } from "@/components/docs/tasks/doc-tasks"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useSelectedWords } from "@/lib/hooks/use-selected-words"
import { shortDate } from "@/lib/docs/dates"
import { MAIL_SOURCE } from "@/lib/docs/mail"

type MailText = FunctionReturnType<typeof api.docs.mail.queries.texts>["page"][number]

/** Emails one step brings; the server ends it earlier when they are long. */
const STEP = 20

/** The emails of a thread under the page's own notes, oldest first. A task can be made from what is selected in them. */
export function MailTexts({ docId, tasks }: { docId: Id<"docs">; tasks: PageTasks }) {
  const { results, status, loadMore } = usePaginatedQuery(api.docs.mail.queries.texts, { docId }, { initialNumItems: STEP })
  const textRef = useRef<HTMLDivElement>(null)
  const selected = useSelectedWords(textRef)
  if (status === "LoadingFirstPage") return <Skeleton className="mt-9 h-24" />
  if (results.length === 0) return null
  return (
    <section aria-label="Emails" className="mt-9 border-t border-border-subtle pt-5">
      <header className="flex min-h-7 flex-wrap items-center gap-1.5 text-ui text-muted-foreground">
        <DocIcon source={MAIL_SOURCE} />
        <span className="font-medium text-foreground">{results.length > 1 ? "Emails" : "Email"}</span>
        <span className="flex-1" />
        {selected ? (
          // Pressing it must not take the selection away first.
          <Button variant="outline" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => void tasks.createFrom(selected)}>
            Create task
          </Button>
        ) : null}
      </header>
      <div ref={textRef} data-outside className="mt-3 flex flex-col gap-6">
        {results.map((mail) => <Mail key={mail.id ?? docId} mail={mail} />)}
      </div>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button variant="quiet" size="sm" className="mt-3 -ml-2" disabled={status === "LoadingMore"} onClick={() => loadMore(STEP)}>
          Show more
        </Button>
      ) : null}
    </section>
  )
}

function Mail({ mail }: { mail: MailText }) {
  return (
    <article data-email={mail.id ?? undefined}>
      <p className="flex min-w-0 items-baseline gap-2 pb-1 text-ui">
        {mail.name ? <span className="shrink-0 font-medium">{mail.name}</span> : null}
        {mail.to ? <span className="min-w-0 truncate text-xs text-muted-foreground">To {mail.to}</span> : null}
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortDate(mail.at)}</span>
      </p>
      {mail.parts ? <MailParts parts={mail.parts} /> : mail.id ? <LongMail messageId={mail.id} /> : null}
    </article>
  )
}

/** One that did not fit in the step it came with. */
function LongMail({ messageId }: { messageId: Id<"docMessages"> }) {
  const { data: parts, error } = useOptionalQuery(api.docs.mail.queries.text, { messageId })
  if (parts) return <MailParts parts={parts} />
  if (parts === undefined && !error) return <Skeleton className="h-16" />
  return <p className="text-ui text-muted-foreground">This email could not be shown.</p>
}
