"use client"

import { useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { scrollerOf } from "@/components/docs/editor/geometry"
import { GapRow, MailRow, type Email } from "@/components/mails/mail-row"
import { MailText, type Quoted } from "@/components/mails/mail-text"
import { ThreadTexts } from "@/components/mails/thread-texts"
import { Skeleton } from "@/components/ui/skeleton"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { emailDates, itemsOf, receiverNames, viewAt } from "@/lib/docs/mail-view"

/** Where a thread is opened. A new object opens it there again. */
export type Aim = { messageId: Id<"docMessages"> }

/** Rows drawn before the emails are here: as many as a long thread shows at first. */
const ROWS_AT_FIRST = 5

type ThreadProps = {
  docId: Id<"docs">
  /** Emails it has; 0 when it is kept as one text. */
  count: number
  aim: Aim | null
  quoted: Quoted
  /** All the words, one email after the other. */
  isFlat?: boolean
}

/** The emails of a thread, under its row. Read only while they are on the screen. */
export function ThreadEmails({ docId, count, aim, quoted: { messageId, quote }, isFlat = false }: ThreadProps) {
  const { data: thread, error } = useOptionalQuery(api.docs.mail.queries.thread, { docId })
  // Asked for together with the rows, so the open email does not come a step after them.
  useOptionalQuery(api.docs.mail.queries.text, aim && !isFlat && thread === undefined ? { messageId: aim.messageId } : "skip")
  const dates = useMemo(() => emailDates(thread?.emails ?? []), [thread])
  // One object for the same words, or every text would be drawn again with each letter typed in the find field.
  const quoted = useMemo((): Quoted => ({ messageId, quote }), [messageId, quote])
  if (error) return <p className="px-2 py-1.5 text-muted-foreground">These emails could not be loaded.</p>
  if (thread === undefined) {
    return (
      <div className="flex flex-col gap-2 px-2 py-1.5" aria-label="Loading emails" role="status">
        {Array.from({ length: Math.min(Math.max(count, 1), ROWS_AT_FIRST) }, (_, i) => <Skeleton key={i} className="h-7" />)}
      </div>
    )
  }
  if (thread === null) return null
  // A page that keeps no emails has one text, shown the way Read all shows them.
  if (isFlat || thread.emails.length === 0) return <ThreadTexts docId={docId} emails={thread.emails} dates={dates} aim={aim} quoted={quoted} />
  return <FoldedEmails emails={thread.emails} dates={dates} aim={aim} quoted={quoted} />
}

function FoldedEmails({ emails, dates, aim, quoted }: { emails: Email[]; dates: Map<string, string>; aim: Aim | null; quoted: Quoted }) {
  const startAt = () => {
    const target = emails.find(({ id }) => id === aim?.messageId) ?? emails[emails.length - 1]
    return { aim, view: viewAt(emails.map(({ id }) => id), target.id), open: new Set<string>([target.id]) }
  }
  // Made once for an aim: an email that comes in later is one more row, whatever else is open.
  const [state, setState] = useState(startAt)
  if (state.aim !== aim) setState(startAt())
  const { view, open } = state
  const items = itemsOf(emails, view)
  const listRef = useRef<HTMLDivElement>(null)

  const toggle = (id: string) => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setState({ ...state, open: next })
  }

  const reveal = (gap: Email[], isAboveOpen: boolean) => {
    const rowOf = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-mail="${CSS.escape(id)}"]`)
    const after = emails[emails.indexOf(gap[gap.length - 1]) + 1]
    const from = rowOf(after.id)?.getBoundingClientRect().top ?? 0
    flushSync(() => setState({ ...state, view: { ...view, shown: new Set([...view.shown, ...gap.map(({ id }) => id)]) } }))
    const anchor = rowOf(after.id)
    if (isAboveOpen && anchor) {
      // The email somebody reads stays where it is; the others go above it.
      const scroller = scrollerOf(anchor)
      scroller.scrollTop += anchor.getBoundingClientRect().top - from
    }
    // The pressed row is gone: the focus goes to the revealed email next to where it was.
    rowOf(gap[isAboveOpen ? gap.length - 1 : 0].id)?.querySelector("button")?.focus({ preventScroll: true })
  }

  return (
    <div ref={listRef} className="flex flex-col">
      {items.map((item, i) => {
        if (item.type === "gap") {
          const isAboveOpen = items.slice(i).some((later) => later.type === "email" && open.has(later.email.id))
          return <GapRow key={`gap-${item.emails[0].id}`} count={item.emails.length} onReveal={() => reveal(item.emails, isAboveOpen)} />
        }
        const { email } = item
        return (
          <MailRow key={email.id} email={email} date={dates.get(email.id) ?? ""} isOpen={open.has(email.id)} onToggle={() => toggle(email.id)}>
            <div className="px-4 pt-0.5 pb-4 pl-9.25">
              {email.to ? <p dir="auto" className="mb-2.5 line-clamp-2 text-xs text-muted-foreground" title={email.to}>To {receiverNames(email.to)}</p> : null}
              <MailText messageId={email.id} quoted={quoted} />
            </div>
          </MailRow>
        )
      })}
    </div>
  )
}
