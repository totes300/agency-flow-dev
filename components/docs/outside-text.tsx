"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "convex/react"
import { ChevronRightIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocContent } from "@/components/docs/editor/doc-content"
import { DocIcon } from "@/components/docs/doc-icon"
import type { PageTasks } from "@/components/docs/tasks/doc-tasks"
import { ShownTasks } from "@/components/docs/tasks/shown-tasks"
import { WAIT_MS } from "@/components/docs/use-open-at"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { isMail } from "@/lib/docs/mail"
import { cn } from "@/lib/utils"

/** The transcript line a source number points to; `at` makes a second click on it count. */
export type CitedLine = { line: number; at: number }

/**
 * Under the page's own text: the summary of the call or the email, as it came,
 * and the transcript. Nobody edits it here; a task can be made from it.
 */
export function OutsideText({ docId, tasks, cited }: { docId: Id<"docs">; tasks: PageTasks; cited: CitedLine | null }) {
  const outside = useQuery(api.docs.sync.synced, { docId })
  const textRef = useRef<HTMLDivElement>(null)
  const selected = useSelectedWords(textRef)
  if (!outside) return null
  const mail = isMail(outside.source)
  return (
    <section aria-label={mail ? "Email" : "Call summary"} className="mt-9 border-t border-border-subtle pt-5">
      <header className="flex min-h-7 flex-wrap items-center gap-1.5 text-ui text-muted-foreground">
        <DocIcon source={outside.source ?? "call"} />
        <span className="font-medium text-foreground">{mail ? "Email" : "Call summary"}</span>
        {outside.source && !mail ? <span>from {outside.source}</span> : null}
        <span className="flex-1" />
        {selected ? (
          // Pressing it must not take the selection away first.
          <Button variant="outline" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => void tasks.createFrom(selected)}>
            Create task
          </Button>
        ) : tasks.openCheckboxes > 0 ? (
          <Button variant="outline" size="sm" onClick={tasks.createAll}>
            Create {tasks.openCheckboxes > 1 ? `${tasks.openCheckboxes} tasks` : "task"}
          </Button>
        ) : null}
      </header>
      {outside.content ? (
        <div ref={textRef} data-outside className="mt-3">
          <ShownTasks docId={docId} content={outside.content}>
            <DocContent content={outside.content} />
          </ShownTasks>
        </div>
      ) : null}
      {outside.hasTranscript ? <Transcript docId={docId} cited={cited} /> : null}
    </section>
  )
}

function Transcript({ docId, cited }: { docId: Id<"docs">; cited: CitedLine | null }) {
  const [open, setOpen] = useState(cited !== null)
  // Every click on a source number opens it, also after it was folded.
  const [openedFor, setOpenedFor] = useState(cited?.at)
  if (cited && cited.at !== openedFor) {
    setOpenedFor(cited.at)
    setOpen(true)
  }
  const lines = useQuery(api.docs.sync.transcript, open ? { docId } : "skip")
  const lineRef = useRef<HTMLParagraphElement>(null)
  const ready = lines !== undefined
  const speakers = useMemo(() => speakersIn(lines ?? []), [lines])
  useEffect(() => {
    if (!cited || !ready || Date.now() - cited.at > WAIT_MS) return
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    lineRef.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" })
  }, [cited, ready])
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-3">
      <CollapsibleTrigger asChild>
        <Button variant="quiet" size="sm" className="-ml-2">
          <ChevronRightIcon className={cn("transition-transform", open && "rotate-90")} />
          Transcript
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1 flex flex-col gap-2 text-sm">
        {lines === undefined ? (
          <Skeleton className="h-24" />
        ) : (
          lines.map((raw, i) => {
            const { time, who, words } = lineOf(raw, speakers)
            const isCited = cited?.line === i + 1
            return (
              <p key={i} ref={isCited ? lineRef : undefined} className={cn("rounded-sm px-1", isCited && "bg-warning/20")}>
                {time ? <span className="mr-2.5 text-xs text-muted-foreground tabular-nums">{time}</span> : null}
                {who ? <span className="mr-1.5 font-medium">{who}</span> : null}
                {words}
              </p>
            )
          })
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

const LINE = /^(?:\[([\d:]+)\]\s*)?(?:([^:]{1,60}):\s)?(.*)$/

/** Who speaks: named after a time, or before more than one line. "We need one thing: money" names nobody. */
export function speakersIn(lines: readonly string[]): ReadonlySet<string> {
  const speakers = new Set<string>()
  const once = new Set<string>()
  for (const line of lines) {
    const [, time, who] = LINE.exec(line) ?? []
    if (!who) continue
    if (time || once.has(who)) speakers.add(who)
    once.add(who)
  }
  return speakers
}

/** "[00:12] Laura: words", as transcripts are kept; any other line is all words. */
export function lineOf(line: string, speakers: ReadonlySet<string>) {
  const [, time, who, words] = LINE.exec(line) ?? []
  if (who && !speakers.has(who)) return { time, who: undefined, words: `${who}: ${words}` }
  return { time, who, words: words ?? line }
}

/** The words selected inside `ref`, "" when there are none. */
function useSelectedWords(ref: React.RefObject<HTMLElement | null>): string {
  const [words, setWords] = useState("")
  useEffect(() => {
    const onChange = () => {
      const selection = document.getSelection()
      const inside = selection && !selection.isCollapsed && ref.current?.contains(selection.anchorNode) && ref.current.contains(selection.focusNode)
      setWords(inside ? selection.toString().replace(/\s+/g, " ").trim() : "")
    }
    document.addEventListener("selectionchange", onChange)
    return () => document.removeEventListener("selectionchange", onChange)
  }, [ref])
  return words
}
