import type { ActivityEvent } from "../convex/tasks/model"
import { PRIORITY_LABELS } from "../convex/tasks/model"
import { formatDueDate } from "./activity"

/**
 * What happened on a task since you last looked, in words
 * (docs/prd-my-tasks-journal.md §2.8): "Dana left 2 comments", "Mark added a
 * sub-task". The one place with these words, for the app's Today list and for
 * agents (MCP `fetch("today")`). Pure; `convex/tasks/news.ts` reads the events.
 *
 * It says who did what, not the field that changed, so its phrases are its
 * own; the Activity feed keeps `formatActivityText` (lib/activity.ts).
 */

/** The last events shown when somebody rests on the headline. */
export const NEWS_EVENTS_SHOWN = 3

/** One activity row as the reader hands it over. */
export type NewsSource = {
  id: string
  at: number
  event: ActivityEvent
  /** Tells people apart; `name` is what is shown. */
  actor: { key: string; name: string }
  /** Whether it is about the reader ("assigned you"). */
  aboutMe: boolean
  /** The comment's text. */
  comment?: string
}

export type NewsEvent = {
  id: string
  at: number
  /** "Dana" */
  who: string
  /** "added a sub-task" */
  did: string
  /** The comment, the sub-task's title or the new date; null when `did` says it all. */
  detail: string | null
}

export type TaskNews = {
  headline: string
  count: number
  /** There is more than was read: `count` is a lower bound. */
  more: boolean
  /** The last three, oldest first. */
  events: NewsEvent[]
}

function dateChange(what: string, metadata: { from: string | null; to: string | null }): string {
  if (!metadata.to) return `removed the ${what}`
  return `${metadata.from ? "moved" : "set"} the ${what}`
}

/** One event as a verb phrase. */
function did({ event, aboutMe }: NewsSource): string {
  switch (event.type) {
    case "comment_added":
      return "commented"
    case "subtask_created":
      return "added a sub-task"
    case "subtask_completed":
      return "finished a sub-task"
    case "subtask_moved":
      return event.metadata.direction === "in" ? "moved a sub-task here" : "moved a sub-task away"
    case "status_changed":
      return `moved it to ${event.metadata.to}`
    case "assignee_added":
      return `assigned ${aboutMe ? "you" : event.metadata.userName}`
    case "assignee_removed":
      return `unassigned ${aboutMe ? "you" : event.metadata.userName}`
    case "due_date_changed":
      return dateChange("due date", event.metadata)
    case "start_date_changed":
      return dateChange("start date", event.metadata)
    case "priority_changed":
      return `changed the priority to ${PRIORITY_LABELS[event.metadata.to]}`
    case "label_added":
      return `added the label ${event.metadata.labelName}`
    case "label_removed":
      return `removed the label ${event.metadata.labelName}`
    case "category_changed":
      return `changed the category to ${event.metadata.to}`
    case "project_changed":
      return event.metadata.to ? `moved it to the project ${event.metadata.to}` : "removed it from its project"
    case "parent_changed":
      return event.metadata.to ? `made it a sub-task of ${event.metadata.to}` : "turned it into its own task"
    case "email_added":
      return "added a client email"
    case "task_created":
      return "created the task"
    default:
      return "updated the task"
  }
}

/** Several of one kind by one person. What only has a latest value (a status, a date) has no plural. */
const DID_MANY: Partial<Record<ActivityEvent["type"], (n: number) => string>> = {
  comment_added: (n) => `left ${n} comments`,
  subtask_created: (n) => `added ${n} sub-tasks`,
  subtask_completed: (n) => `finished ${n} sub-tasks`,
  subtask_moved: (n) => `moved ${n} sub-tasks`,
  assignee_added: (n) => `assigned ${n} people`,
  assignee_removed: (n) => `unassigned ${n} people`,
  email_added: (n) => `added ${n} client emails`,
  label_added: (n) => `added ${n} labels`,
  label_removed: (n) => `removed ${n} labels`,
}

function detail({ event, comment }: NewsSource): string | null {
  switch (event.type) {
    case "comment_added":
      return comment || null
    case "subtask_created":
    case "subtask_completed":
    case "subtask_moved":
      return event.metadata.title
    case "due_date_changed":
    case "start_date_changed":
      return event.metadata.to ? formatDueDate(event.metadata.to) : null
    default:
      return null
  }
}

/** The news of one task out of its events, oldest first; null without any. */
export function taskNews(events: readonly NewsSource[], more = false): TaskNews | null {
  const last = events.at(-1)
  if (!last) return null
  const count = events.length
  const n = `${count}${more ? "+" : ""}`
  const oneActor = events.every((e) => e.actor.key === last.actor.key)
  const oneKind = events.every((e) => e.event.type === last.event.type)

  let headline: string
  if (!oneActor) headline = `${n} updates`
  else if (!oneKind || more) headline = `${last.actor.name} made ${n} updates`
  else headline = `${last.actor.name} ${(count > 1 && DID_MANY[last.event.type]?.(count)) || did(last)}`

  return {
    headline,
    count,
    more,
    events: events.slice(-NEWS_EVENTS_SHOWN).map((e) => ({
      id: e.id,
      at: e.at,
      who: e.actor.name,
      did: did(e),
      detail: detail(e),
    })),
  }
}
