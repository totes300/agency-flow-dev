"use client"

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import Link from "next/link"
import { usePaginatedQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { scrollerOf } from "@/components/docs/editor/geometry"
import { EmptyState } from "@/components/empty-state"
import { CallRowLink } from "@/components/mails/call-row"
import { FindField } from "@/components/mails/find-field"
import { FoundCalls } from "@/components/mails/found-calls"
import { useListMemory, type CallRow, type LeftList } from "@/components/mails/list-memory"
import { LoadMore } from "@/components/mails/load-more"
import { HitsSkeleton } from "@/components/mails/mail-hits"
import { steadyRows } from "@/components/mails/steady-rows"
import { useAnswer } from "@/components/mails/use-answer"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { phraseOf } from "@/lib/docs/phrase"
import { docHref } from "@/lib/docs/places"

/** Rows one step brings; the server gives at most 100. */
const STEP = 50
const STEP_MAX = 100
const ROWS_AT_FIRST = 10
/** The newest rows, where a project or client shows what it has. */
const RECENT = 5

/** Everything under a "Calls and emails" page, newest first, and a search in all of it. Give it the page as its key. */
export function CallsList({ docId, about }: { docId: Id<"docs">; about: "project" | "client" }) {
  const memory = useListMemory()
  const [left] = useState(() => memory?.leftAt(docId) ?? null)
  const ref = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLInputElement>(null)
  const { typed, type, clear, answer, isRenewing, hasFailed } = useAnswer(api.docs.mail.queries.searchCalls, (text) => ({ docId, text }), { text: left?.typed ?? "", answer: left?.answer })
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(left?.expanded ?? new Set())
  const phrase = useMemo(() => (answer ? phraseOf(answer.text) : null), [answer])
  const isAtTop = useIsAtTop(ref, left)
  const { rows, status, loadMore } = useSteadyCalls(docId, left, isAtTop)
  useRemembered(ref, docId, { typed, answer, expanded, rows: rows ?? [] })
  useEffect(() => {
    // On a phone it would bring up the keyboard.
    if (left?.typed && window.matchMedia("(pointer: fine)").matches) fieldRef.current?.focus({ preventScroll: true })
  }, [left])

  const retype = (text: string) => {
    type(text)
    setExpanded(new Set())
  }
  const found = answer?.found
  return (
    <div ref={ref} className="@container text-ui">
      <div className="mb-3 flex">
        <FindField
          label="Search calls and emails"
          inputRef={fieldRef}
          value={typed}
          onType={retype}
          onClear={clear}
          said={hasFailed ? "Could not search" : found ? <span className="sr-only">{found.total + found.otherCount}{found.incomplete ? " or more" : ""} found</span> : null}
        />
      </div>
      {found && phrase ? (
        <FoundCalls
          found={found}
          phrase={phrase}
          expanded={expanded}
          onExpand={(id) => setExpanded(new Set([...expanded, id]))}
          onOpen={(hit) => memory?.hand(hit ? { from: docId, text: answer.text, ...hit } : null)}
        />
      ) : isRenewing ? (
        <HitsSkeleton />
      ) : null}
      {/* Kept while the hits are shown, so whoever clears the field is where they were. */}
      <div hidden={!!found || isRenewing}>
        {!rows ? (
          <CallsSkeleton count={ROWS_AT_FIRST} />
        ) : rows.length === 0 && status === "Exhausted" ? (
          <EmptyState
            className="py-10"
            art="letter"
            title="No calls or emails yet"
            description={`Every call and email of this ${about} lands here once your AI app saves it.`}
            action={
              <Button asChild variant="outline">
                <Link href="/connected-apps">Connect an app</Link>
              </Button>
            }
          />
        ) : (
          <CallRows rows={rows} onOpen={() => memory?.hand(null)} />
        )}
        {rows && (status === "CanLoadMore" || status === "LoadingMore") ? (
          <div className="flex justify-center py-1">
            <LoadMore isLoading={status === "LoadingMore"} onMore={() => loadMore(STEP)} />
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** The newest of them, and the way to all. */
export function RecentCalls({ docId }: { docId: Id<"docs"> }) {
  const { results, status } = usePaginatedQuery(api.docs.mail.queries.calls, { docId }, { initialNumItems: RECENT })
  return (
    <div className="@container text-ui">
      {status === "LoadingFirstPage" ? <CallsSkeleton count={RECENT} /> : <CallRows rows={results.slice(0, RECENT)} />}
      {status === "CanLoadMore" ? (
        <Button asChild variant="quiet" size="sm">
          <Link href={docHref(docId)}>Show all</Link>
        </Button>
      ) : null}
    </div>
  )
}

function CallRows({ rows, onOpen }: { rows: readonly CallRow[]; onOpen?: () => void }) {
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.docId}>
          <CallRowLink row={row} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  )
}

/** As high as the rows that will stand there. */
function CallsSkeleton({ count }: { count: number }) {
  return (
    <div role="status" aria-label="Loading calls and emails">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex h-19.5 items-center px-3 @lg:h-10">
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  )
}

/** The rows as they come in, and for somebody who is further down as they were. */
function useSteadyCalls(docId: Id<"docs">, left: LeftList | null, isAtTop: boolean) {
  const [atFirst] = useState(() => Math.min(Math.max(STEP, left?.rows.length ?? 0), STEP_MAX))
  const { results: loaded, status, loadMore } = usePaginatedQuery(api.docs.mail.queries.calls, { docId }, { initialNumItems: atFirst })
  const [kept, setKept] = useState<{ of: readonly CallRow[] | null; rows: readonly CallRow[] | null }>({ of: null, rows: left?.rows.length ? left.rows : null })
  const isHere = status !== "LoadingFirstPage"
  if (isHere && kept.of !== loaded) setKept({ of: loaded, rows: isAtTop || !kept.rows ? loaded : steadyRows(kept.rows, loaded, status === "Exhausted") })
  else if (isHere && isAtTop && kept.rows !== loaded) setKept({ of: loaded, rows: loaded })
  // Rows from before that were not looked up again yet.
  const isBehind = (kept.rows?.length ?? 0) > loaded.length
  useEffect(() => {
    if (isBehind && status === "CanLoadMore") loadMore(STEP)
  }, [isBehind, status, loadMore])
  return { rows: kept.rows, status, loadMore }
}

/** Less than this from the top is the top. */
const TOP_PX = 4

/** Brings the list back to where it was left, and says whether its first rows are on the screen. */
function useIsAtTop(ref: RefObject<HTMLElement | null>, left: LeftList | null): boolean {
  const [isAtTop, setIsAtTop] = useState((left?.top ?? 0) <= TOP_PX)
  useLayoutEffect(() => {
    if (!ref.current) return
    const scroller = scrollerOf(ref.current)
    if (left) scroller.scrollTop = left.top
    const onScroll = () => setIsAtTop(scroller.scrollTop <= TOP_PX)
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [ref, left])
  return isAtTop
}

/** Remembers the list as it is when somebody leaves it. */
function useRemembered(ref: RefObject<HTMLElement | null>, docId: Id<"docs">, list: Omit<LeftList, "top">) {
  const memory = useListMemory()
  const leave = useEffectEvent((top: number) => memory?.leave(docId, { ...list, top }))
  useLayoutEffect(() => {
    if (!ref.current) return
    const scroller = scrollerOf(ref.current)
    // While the page goes away it is still as long as it was, so the place is still right.
    return () => leave(scroller.scrollTop)
  }, [ref])
}
