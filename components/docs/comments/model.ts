/** What the comments of a page show and where (docs/prd-docs.md §5 "Comments"), apart from React. */
import type { FunctionReturnType } from "convex/server"
import type { RunView } from "@/convex/agents/runViews"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { TITLE_MAX, readWords } from "@/components/docs/tasks/drafts"
import { isFailedRun, isOpenRun } from "@/components/agents/runs"
import type { Person } from "@/components/docs/editor/typed-chips"
import { docSchema } from "@/lib/docs/schema"
import type { Node as PMNode } from "@tiptap/pm/model"

export type Thread = FunctionReturnType<typeof api.docs.comments.list>["threads"][number]
export type Comment = Thread["comments"][number]
export type Filter = { state: "open" | "resolved" | "all"; person: string | null }

/** The width of a card, how far right of the text it starts, and the page width from which cards fit. */
export const CARD_WIDTH = 262
export const CARD_LEFT = 28
export const CARDS_FROM_WIDTH = 930
/** From here the list of comments fits beside the page; below it is a sheet. */
export const PANEL_FROM_WIDTH = 560
/** What cards need right of the page's own column (768 px at most). */
const CARD_ROOM = 304
const PAGE_WIDTH = 768

/** Space to keep free on the right, so the text moves only as far as the cards need. */
export const cardRoom = (width: number) => Math.min(CARD_ROOM, Math.max(0, 2 * CARD_ROOM + PAGE_WIDTH - width))

const GAP = 8
/** A card starts a little above its line, so the first name is level with the words. */
const LIFT = 10

/**
 * Where each card goes: the open one stays at its own line, the others are next
 * to their words or as near as the cards between allow. With none open the first holds its place.
 */
export function placeCards(cards: readonly { id: string; line: number; height: number }[], openId: string | null): Map<string, number> {
  const sorted = cards.map((card) => ({ ...card, top: card.line - LIFT })).sort((a, b) => a.top - b.top)
  const placed = new Map<string, number>()
  if (sorted.length === 0) return placed
  const fixed = Math.max(0, sorted.findIndex((card) => card.id === openId))
  let edge = -Infinity
  for (const card of sorted.slice(fixed)) {
    const top = Math.max(card.top, edge)
    placed.set(card.id, top)
    edge = top + card.height + GAP
  }
  edge = sorted[fixed].top - GAP
  for (const card of sorted.slice(0, fixed).reverse()) {
    const top = Math.min(card.top, edge - card.height)
    placed.set(card.id, top)
    edge = top - GAP
  }
  // No room above for all of them: then everything goes down from the top.
  if (Math.min(...placed.values()) < 0) {
    edge = 0
    for (const card of sorted) {
      const top = Math.max(placed.get(card.id)!, edge)
      placed.set(card.id, top)
      edge = top + card.height + GAP
    }
  }
  return placed
}

const SAME_LINE = 12

/** Threads on one line share one count. */
export function groupByLine(marks: readonly { id: string; line: number; count: number }[]): { ids: string[]; line: number; count: number }[] {
  const groups: { ids: string[]; line: number; count: number }[] = []
  for (const { id, line, count } of [...marks].sort((a, b) => a.line - b.line)) {
    const last = groups.at(-1)
    if (last && line - last.line < SAME_LINE) {
      last.ids.push(id)
      last.count += count
    } else groups.push({ ids: [id], line, count })
  }
  return groups
}

/** A closed thread with more than two replies shows the first comment and the last. */
export function foldComments(comments: readonly Comment[], isOpen: boolean): { shown: Comment[]; hidden: number } {
  const replies = comments.length - 1
  return isOpen || replies <= 2 ? { shown: [...comments], hidden: 0 } : { shown: [comments[0], comments[comments.length - 1]], hidden: replies - 1 }
}

type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] }

const isAbout = (comment: Comment, person: string) => comment.author.id === person || comment.content.includes(`"id":${JSON.stringify(person)}`)

/** Latest activity first. A person's threads are those they wrote in or are mentioned in. */
export function filterThreads(open: readonly Thread[], resolved: readonly Thread[], { state, person }: Filter): Thread[] {
  return [...(state === "resolved" ? [] : open), ...(state === "open" ? [] : resolved)]
    .filter((thread) => person === null || thread.comments.some((comment) => isAbout(comment, person)))
    .sort((a, b) => b.lastAt - a.lastAt)
}

/** Text arrives a moment after its thread: only later does a missing place mean that the words were deleted. */
const SETTLE_MS = 10_000
export const isGone = (thread: Thread, inText: ReadonlySet<string>, at: number): boolean =>
  thread.about !== "page" && !inText.has(thread.id) && at - thread.comments[0].at > SETTLE_MS

// ── Runs of agents ──

/** The latest run of each agent, the newest last. `runs` come newest first. */
function latestOfEach(runs: readonly RunView[]): RunView[] {
  const agents = new Map<string, RunView>()
  for (const run of runs) {
    const who = run.agent.agentId ?? `${run.agent.userId} ${run.agent.via ?? ""}`
    if (!agents.has(who)) agents.set(who, run)
  }
  return [...agents.values()].reverse()
}

/** The runs a thread shows at its end: those that go on, failed, or were stopped with nothing written since. A finished one is under its answer. */
export function runsOfThread(runs: readonly RunView[], { id, comments }: Pick<Thread, "id" | "comments">): RunView[] {
  const lastAt = comments.at(-1)?.at ?? 0
  return latestOfEach(runs.filter((run) => run.thread.docThreadId === id)).filter(
    (run) => isOpenRun(run) || isFailedRun(run) || (run.state === "stopped" && (run.endedAt ?? 0) >= lastAt),
  )
}

const DAY_MS = 24 * 60 * 60_000

/**
 * The runs with no other place on the page: asked for in its text or started on
 * it, and those of a thread that does not show, as it is resolved or not loaded.
 * `threads` are the ones that show, null until that is known. Only while they go on or failed. A page is read for years, so an old
 * failure leaves it when it leaves the lists (convex/agents/runViews.ts isStale).
 */
export function runsOfPage(runs: readonly RunView[], threads: ReadonlySet<string> | null, now: number): RunView[] {
  const places = new Set(runs.map((run) => run.thread.docThreadId).filter((id) => id === null || (threads !== null && !threads.has(id))))
  return [...places].flatMap((id) => latestOfEach(runs.filter((run) => run.thread.docThreadId === id))).filter(
    (run) => isOpenRun(run) || (isFailedRun(run) && now - (run.endedAt ?? 0) < (run.agent.agentId ? 7 * DAY_MS : DAY_MS)),
  )
}

/**
 * The agents that started on what this comment asked: the last one by a person
 * before the run. Not of who asked: after Try again that is who clicked. An
 * agent that asked another one wrote it itself.
 */
export function seenBy(runs: readonly RunView[], { id, comments }: Pick<Thread, "id" | "comments">, comment: Comment): RunView[] {
  return latestOfEach(
    runs.filter(
      (run) =>
        run.thread.docThreadId === id && run.startedAt !== null && comments.findLast((c) => (!c.author.isAgent || c.author.id === run.askedBy.userId) && c.at <= run.createdAt)?.id === comment.id,
    ),
  )
}

/** Everyone who wrote in these threads, once. */
export function writersOf(threads: readonly Thread[]): { id: Id<"users">; name: string }[] {
  const people = new Map(threads.flatMap((t) => t.comments.map((c) => [c.author.id, c.author.name] as const)))
  return [...people].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}

export function parse(content: string): Json {
  try {
    return JSON.parse(content) as Json
  } catch {
    return {}
  }
}

const INLINE = new Set(["text", "mention", "dateMention", "pageMention", "hardBreak"])

/** Paragraphs of words and chips: what people write. An agent's lists, tables and code need the page's own view. */
export const isPlain = (doc: Json): boolean =>
  (doc.content ?? []).every((block) => block.type === "paragraph" && (block.content ?? []).every((node) => INLINE.has(node.type ?? "")))

/** The people a comment mentions, once each. */
export function mentionedIn(doc: Json): string[] {
  const ids = new Set<string>()
  const look = (node: Json) => {
    if (node.type === "mention" && typeof node.attrs?.id === "string") ids.add(node.attrs.id)
    node.content?.forEach(look)
  }
  look(doc)
  return [...ids]
}

/** A comment as a task: its words, the first person and the date, read as on any line of a page. */
export function taskFrom(content: string, people: readonly Person[], fallback: string, today: Date): { title: string; assigneeIds: string[]; dueDate?: string } {
  const nodes: PMNode[] = []
  const schema = docSchema()
  schema.nodeFromJSON(parse(content)).descendants((node) => {
    if (node.isInline) nodes.push(node)
    else if (node.isTextblock && nodes.length > 0) nodes.push(schema.text(" "))
  })
  const { title, ...rest } = readWords(nodes, people, today)
  return { ...rest, title: (title || fallback).slice(0, TITLE_MAX) }
}

export type { Json }
