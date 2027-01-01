"use client"

import type { MailFinder, MailHit } from "@/components/mails/use-mail-finder"
import { EmptyState } from "@/components/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"
import { mailSubject } from "@/lib/docs/mail"
import type { FoundLine } from "@/lib/docs/phrase"

/** An email that says it, as one line. */
export const HIT_ROW =
  "focus-ring flex min-h-11 w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-lg px-3 py-2 text-left hover:bg-muted @lg:h-9 @lg:min-h-0 @lg:flex-nowrap @lg:py-0"

export function HitLine({ hit: { name, at, ...found } }: { hit: MailHit }) {
  return (
    <>
      <span dir="auto" className="min-w-0 flex-1 truncate @lg:w-21 @lg:flex-none">{name}</span>
      <span dir="auto" className="order-last min-w-0 basis-full truncate @lg:order-none @lg:flex-1 @lg:basis-0">
        <FoundWords found={found} />
      </span>
      <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">{shortDate(at)}</span>
    </>
  )
}

/** A line with the words in it that somebody looks for. */
export function FoundWords({ found: { line, start, end } }: { found: FoundLine }) {
  return (
    <>
      {line.slice(0, start)}
      <mark className="rounded-xs bg-found px-px text-inherit">{line.slice(start, end)}</mark>
      {line.slice(end)}
    </>
  )
}

/** No hit. When not everything could be looked through, it does not say that nobody wrote it. */
export function NoHits({ isPartial, title, description }: { isPartial: boolean; title: string; description?: string }) {
  return isPartial ? (
    <EmptyState className="py-10" art="magnifier" size="sm" title="Nothing found so far" description="Not everything could be searched for this. Try the words next to it." />
  ) : (
    <EmptyState className="py-10" art="magnifier" size="sm" title={title} description={description} />
  )
}

/** In place of hits that are on their way. */
export function HitsSkeleton() {
  return (
    <div role="status" aria-label="Searching">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex h-15 items-center px-3 @lg:h-9">
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  )
}

/** The emails that say it, each with the line it stands in; under their subject when they are of more than one thread. */
export function MailHits({ finder: { threads, isRenewing, isAtLeast, pick } }: { finder: MailFinder }) {
  if (isRenewing) return <HitsSkeleton />
  if (threads.length === 0) return <NoHits isPartial={isAtLeast} title="No email says that." />
  return threads.map(({ docId, subject, hits }) => (
    <section key={docId} aria-label={mailSubject(subject)} className="text-ui">
      {threads.length > 1 ? <h3 dir="auto" className="truncate px-3 pt-3.5 pb-1.25 text-xs text-muted-foreground">{mailSubject(subject)}</h3> : null}
      {hits.map((hit) => (
        <button key={hit.messageId} type="button" className={HIT_ROW} onClick={() => pick({ docId, messageId: hit.messageId })}>
          <HitLine hit={hit} />
        </button>
      ))}
    </section>
  ))
}
