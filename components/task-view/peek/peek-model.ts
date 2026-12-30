import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { isClosedCategory, type TaskCategory } from "@/convex/tasks/model"

/** What the hover cards of the list say, and in which order. No React here. */

// ─── Comments ────────────────────────────────────────────────────────────────

export type CommentsPreview = NonNullable<FunctionReturnType<typeof api.comments.latestPreview>>
export type CommentPreview = CommentsPreview["comments"][number]

/** Open at most: more new ones than this would make the card a page. */
const OPEN_COMMENTS_MAX = 3
/** One line each, once "3 earlier" is pointed at. */
const EARLIER_COMMENTS_MAX = 3

/** The newest comment is always open, and so are new ones, up to three; the rest is counted and waits in one line each. */
export function splitComments({ comments, total }: CommentsPreview) {
  const lastUnread = comments.findLastIndex((c) => c.isUnread)
  const openCount = Math.min(Math.max(1, lastUnread + 1), OPEN_COMMENTS_MAX)
  const open = comments.slice(0, openCount)
  return {
    open,
    earlier: comments.slice(openCount, openCount + EARLIER_COMMENTS_MAX),
    earlierCount: Math.max(total, comments.length) - open.length,
    hasNewEarlier: lastUnread >= openCount,
  }
}

/** The words of a comment, or what stands in for them when it is only a file. */
export function commentLine({ text, imageUrl, fileName }: CommentPreview): { words: string; isPlaceholder: boolean } {
  const words = text.map((part) => part.text).join("")
  return words ? { words, isPlaceholder: false } : { words: imageUrl ? "Picture" : (fileName ?? "Attachment"), isPlaceholder: true }
}

// ─── Time ────────────────────────────────────────────────────────────────────

export type TimePreview = NonNullable<FunctionReturnType<typeof api.timeEntries.taskPreview>>

const TIME_ROWS_MAX = 5

/** Up to five rows; with more, four and what is left of them. The rows and the rest always add up to the total. */
export function splitTime({ entries, count, minutes }: TimePreview, isRunning: boolean) {
  const timerRows = isRunning ? 1 : 0
  const room = (count + timerRows > TIME_ROWS_MAX ? TIME_ROWS_MAX - 1 : TIME_ROWS_MAX) - timerRows
  const shown = entries.slice(0, room)
  return {
    shown,
    earlierCount: count - shown.length,
    earlierMinutes: minutes - shown.reduce((sum, entry) => sum + entry.minutes, 0),
  }
}

// ─── Sub-tasks ───────────────────────────────────────────────────────────────

const SUBTASKS_MAX = 6

export type SubtaskTone = "news" | "moving" | "waiting" | "closed"
const TONES: readonly SubtaskTone[] = ["news", "moving", "waiting", "closed"]

export function subtaskTone(category: TaskCategory | null, hasNews: boolean): SubtaskTone {
  if (hasNews) return "news"
  if (category === "started") return "moving"
  return category && isClosedCategory(category) ? "closed" : "waiting"
}

/** What is new or moving first, then the list's own order. Up to six; with more, five and "3 more". */
export function pickSubtasks<T extends { tone: SubtaskTone }>(subtasks: readonly T[]): { shown: T[]; more: number } {
  const ordered = TONES.flatMap((tone) => subtasks.filter((s) => s.tone === tone))
  const shown = ordered.length > SUBTASKS_MAX ? ordered.slice(0, SUBTASKS_MAX - 1) : ordered
  return { shown, more: ordered.length - shown.length }
}

// ─── Project ─────────────────────────────────────────────────────────────────

export type ProjectPreview = NonNullable<FunctionReturnType<typeof api.projects.hoverCard>>

/** In full: beside a client's name "T&M" and "Fixed" say too little. */
export const BILLING_NAMES: Record<ProjectPreview["billingType"], string> = {
  retainer: "Monthly retainer",
  fixed: "Fixed price",
  t_and_m: "Time & materials",
  non_billable: "Non-billable",
}
