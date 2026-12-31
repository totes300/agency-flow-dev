"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { flushSync } from "react-dom"
import type { Id } from "@/convex/_generated/dataModel"
import { EmptyState } from "@/components/empty-state"
import { CallRowLink } from "@/components/mails/call-row"
import type { FoundInCalls } from "@/components/mails/list-memory"
import { HIT_ROW, HitLine } from "@/components/mails/mail-hits"
import { mailSubject } from "@/lib/docs/mail"
import { docHref, emailHref } from "@/lib/docs/places"
import type { Phrase } from "@/lib/docs/phrase"
import { cn } from "@/lib/utils"

/** Hits of one thread before somebody asks for the others. */
const HITS_AT_FIRST = 3
const MORE = "focus-ring flex h-11 w-full items-center rounded-lg px-3 text-muted-foreground hover:bg-muted hover:text-foreground @lg:h-8 @lg:pl-6.5"

type FoundCallsProps = {
  found: FoundInCalls
  phrase: Phrase
  expanded: ReadonlySet<string>
  onExpand: (docId: string) => void
  /** Somebody goes to a page: to an email with the words, to all hits of a thread (null), or to one found by its name (nothing). */
  onOpen: (hit?: { docId: Id<"docs">; messageId: Id<"docMessages"> | null }) => void
}

/** What a search in "Calls and emails" found: emails under the subject of their thread, then what has the words in its name or its people. */
export function FoundCalls({ found, phrase, expanded, onExpand, onOpen }: FoundCallsProps) {
  const { threads, others, threadCount, otherCount, incomplete } = found
  if (threads.length + others.length === 0) return <EmptyState className="min-h-64" title="No email or call says that." description="Try another word or a name." />
  const expand = (docId: string, group: Element | null) => {
    flushSync(() => onExpand(docId))
    // The pressed button is gone: the focus goes to the first hit that came.
    group?.querySelectorAll("a")[HITS_AT_FIRST]?.focus({ preventScroll: true })
  }
  const hasCalls = others.some(({ kind }) => kind === "call")
  return (
    <div>
      {threads.map(({ docId, subject, count, hits }) => {
        const shown = expanded.has(docId) ? hits : hits.slice(0, HITS_AT_FIRST)
        const more = count - shown.length
        return (
          <Group key={docId} title={mailSubject(subject)}>
            {shown.map((hit) => (
              <Link key={hit.messageId} href={emailHref(docId, hit.messageId)} className={cn(HIT_ROW, "@lg:pl-6.5")} onClick={() => onOpen({ docId, messageId: hit.messageId })}>
                <HitLine hit={hit} />
              </Link>
            ))}
            {more === 0 ? null : shown.length < hits.length ? (
              <button type="button" className={MORE} onClick={(e) => expand(docId, e.currentTarget.closest("section"))}>{more} more</button>
            ) : (
              // More than one answer brings: the thread itself has them all.
              <Link href={docHref(docId)} className={MORE} onClick={() => onOpen({ docId, messageId: null })}>{more} more in the thread</Link>
            )}
          </Group>
        )
      })}
      {others.length > 0 ? (
        <Group title={hasCalls ? "Subjects, people and calls" : "Subjects and people"}>
          {others.map((row) => <CallRowLink key={row.docId} row={row} phrase={phrase} found={row.found} onOpen={() => onOpen()} />)}
        </Group>
      ) : null}
      {incomplete || threadCount > threads.length || otherCount > others.length ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">There may be more. Add a word to narrow it down.</p>
      ) : null}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 dir="auto" className="truncate px-3 pt-3.5 pb-1.25 text-xs text-muted-foreground">{title}</h2>
      {children}
    </section>
  )
}
