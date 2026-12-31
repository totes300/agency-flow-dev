"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useConvexAuth, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { DocIcon } from "@/components/docs/doc-icon"
import { ClientsNavIcon, ProjectsNavIcon, TasksNavIcon } from "@/components/icons/nav-icons"
import type { SearchTarget } from "@/components/search/search-provider"
import { Command, CommandDialog, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"
import { cutAround, markWords, searchWords } from "@/lib/docs/passage"
import { docHref, docLabel, emailHref, placeHref, whereText } from "@/lib/docs/places"
import { pluralize } from "@/lib/format"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { taskPagePath } from "@/lib/task-detail"

type Results = FunctionReturnType<typeof api.searchEverything.results>
type Row = { key: string; href: string; icon: ReactNode; title: string; writer?: string; passage?: string | null; meta: string; target?: Omit<SearchTarget, "at"> }

const PAUSE_MS = 180
const PASSAGE_CHARS = 130

export function SearchDialog({ open, onOpenChange, onTarget }: { open: boolean; onOpenChange: (open: boolean) => void; onTarget: (target: SearchTarget | null) => void }) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search everything" description="Pages, calls, tasks, projects and clients" className="top-4 sm:top-1/5 sm:max-w-2xl">
      <Results onDone={() => onOpenChange(false)} onTarget={onTarget} />
    </CommandDialog>
  )
}

function Results({ onDone, onTarget }: { onDone: () => void; onTarget: (target: SearchTarget | null) => void }) {
  const router = useRouter()
  const isAdmin = useIsAdmin() ?? false
  const [typed, setTyped] = useState("")
  const [asked, setAsked] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed.trim()), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [typed])

  // The dialog opens with a shortcut, also before the sign-in is known; a query sent then throws.
  const { isAuthenticated } = useConvexAuth()
  const recent = useQuery(api.docs.pages.recent, !isAuthenticated || asked ? "skip" : {})
  const answer = useQuery(api.searchEverything.results, isAuthenticated && asked ? { query: asked } : "skip")
  // The last answer stays until the next one is here, so the list does not blink.
  const [kept, setKept] = useState<{ results: Results; asked: string } | null>(null)
  if (answer && answer !== kept?.results) setKept({ results: answer, asked })
  const shown = asked ? (answer ? { results: answer, asked } : kept) : null

  const words = shown ? searchWords(shown.asked) : []
  const isPartial = shown?.results.incomplete ?? false
  const rows = shown
    ? rowsOf(shown.results, words, isAdmin)
    : (recent ?? []).slice(0, 8).map((doc): Row => ({ key: doc._id, href: docHref(doc._id), icon: <DocIcon source={doc.callSource} />, title: docLabel(doc), meta: whereText(doc) }))
  // A new answer starts at its first result. The same one keeps what was picked, also when its order changes.
  const about = shown?.asked ?? ""
  const first = rows[0]?.key ?? ""
  const [picked, setPicked] = useState({ about, key: first })
  if (picked.about !== about || (picked.key !== first && !rows.some((row) => row.key === picked.key))) setPicked({ about, key: first })
  const isWaiting = asked ? !shown : recent === undefined

  const go = (row: Row) => {
    onTarget(row.target ? { ...row.target, at: Date.now() } : null)
    onDone()
    router.push(row.href)
  }
  // Enter before the answer to the last letter is here: it waits for that answer and opens its first result.
  const isBehind = typed.trim() !== about
  const [entered, setEntered] = useState<string | null>(null)
  const [opens, setOpens] = useState<Row | null>(null)
  if (entered !== null && !isBehind && !isWaiting) {
    // Used up by this answer, also by an empty one: a page found later does not open by itself.
    setEntered(null)
    setOpens(rows[0] ?? null)
  }
  const changeText = (text: string) => {
    setTyped(text)
    setEntered(null)
  }
  const goRef = useRef(go)
  useEffect(() => {
    goRef.current = go
  })
  useEffect(() => {
    if (opens) goRef.current(opens)
  }, [opens])

  return (
    <Command shouldFilter={false} value={picked.key} onValueChange={(key) => setPicked({ about, key })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !isBehind || e.nativeEvent.isComposing) return
        e.preventDefault()
        setEntered(typed.trim())
      }}
    >
      <p role="status" className="sr-only">
        {isWaiting || isBehind ? "Searching" : rows.length === 0 ? "Nothing found" : `${rows.length} ${pluralize(rows.length, "result", "results")}`}
      </p>
      <CommandInput value={typed} onValueChange={changeText} placeholder="Search everything" />
      <CommandList className="max-h-[60dvh]" aria-busy={isWaiting}>
        {!asked && rows.length > 0 ? <p className="px-3 pt-2 pb-1 text-xs text-muted-foreground">Recent</p> : null}
        {isWaiting ? (
          <div className="flex flex-col gap-4 px-3 py-3">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ) : null}
        {!isWaiting && rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-ui text-muted-foreground">
            <span className="block font-medium text-foreground">{asked ? (isPartial ? "Nothing found so far" : "Nothing found") : "No pages yet"}</span>
            {asked ? (isPartial ? "There is more than one search can read. Add a word from what was said." : "Try one word from what was said.") : null}
          </p>
        ) : null}
        {rows.map((row) => (
          <CommandItem
            key={row.key}
            value={row.key}
            className="items-start gap-2.5 py-2"
            onSelect={() => go(row)}
          >
            <span className="mt-0.5 shrink-0 text-muted-foreground">{row.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{row.title}</span>
              {row.passage ? (
                <span className="block text-ui text-muted-foreground">
                  {row.writer ? `${row.writer}: ` : null}
                  {markWords(cutAround(row.passage, words, PASSAGE_CHARS), words).map((piece, i) =>
                    piece.hit ? (
                      <mark key={i} className="rounded-xs bg-warning/25 text-foreground">
                        {piece.text}
                      </mark>
                    ) : (
                      piece.text
                    ),
                  )}
                </span>
              ) : null}
            </span>
            <span className="max-w-2/5 shrink-0 truncate text-ui text-muted-foreground">{row.meta}</span>
          </CommandItem>
        ))}
        {isPartial && rows.length > 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">There may be more. Add a word to narrow it down.</p> : null}
      </CommandList>
    </Command>
  )
}

/** Clients and projects first, then briefs, pages that say every word, tasks, and the rest. */
function rowsOf({ places, pages, tasks }: Results, words: string[], isAdmin: boolean): Row[] {
  const page = (doc: Results["pages"][number]): Row => ({
    key: doc._id,
    href: doc.email ? emailHref(doc._id, doc.email.id) : docHref(doc._id),
    icon: <DocIcon source={doc.source} />,
    title: docLabel({ ...doc, callSource: doc.source }),
    writer: doc.email?.name,
    passage: doc.passage,
    meta: `${whereText(doc)} · ${shortDate(doc.email?.at ?? doc.at)}`,
    // Who wrote in a thread is no sentence of it.
    target: doc.passage && doc.part !== "people" ? { docId: doc._id, words, part: doc.part ?? "page", line: doc.line } : undefined,
  })
  const best = pages.filter((p) => p.hasAll)
  return [
    ...places.map((place): Row =>
      place.kind === "client"
        ? { key: place.id, href: isAdmin ? `/clients/${place.id}` : placeHref({ kind: "client", clientId: place.id }), icon: <ClientsNavIcon className="size-4" />, title: place.name, meta: "Client" }
        : { key: place.id, href: isAdmin ? `/projects/${place.id}` : placeHref({ kind: "project", projectId: place.id }), icon: <ProjectsNavIcon className="size-4" />, title: place.name, meta: place.client ?? "Project" },
    ),
    ...best.map(page),
    ...tasks.map((task): Row => ({ key: task._id, href: taskPagePath(task.identifier), icon: <TasksNavIcon className="size-4" />, title: task.title, passage: task.passage, meta: [task.identifier, task.status].filter(Boolean).join(" · ") })),
    ...pages.filter((p) => !p.hasAll).map(page),
  ]
}
