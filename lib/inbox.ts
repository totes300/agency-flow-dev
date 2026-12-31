/**
 * Pure inbox grouping — server stays one-row-per-event, grouping is
 * presentation (≤200 rows, already in memory).
 *
 * Sections: ISO week of createdAt in the ORG timezone ("This week",
 * "Last week", then "Apr 13–19, 2026" style). Within a section, rows
 * collapse by (task, typeClass) into one group row, comments on a page by thread.
 */

import {
  bucketKey,
  bucketLabel,
  mondayOfWeek,
  todayInTimezone,
} from "@/lib/date-buckets"
import { docLabel } from "@/lib/docs/places"

export type NotificationType =
  | "mention_comment"
  | "mention_description"
  | "assigned"
  | "comment"
  | "comment_reply"
  | "agent_question"
  | "agent_done"
  | "agent_failed"
  | "workflow"
  | "workflow_failed"
  | "workflow_ask"
  | "client_email"

/** Grouping class: the three comment-family types collapse into "comment". */
export type TypeClass = "comment" | "assigned" | "mention_description" | "agent" | "workflow" | "email"

export function typeClass(type: NotificationType): TypeClass {
  switch (type) {
    case "comment":
    case "comment_reply":
    case "mention_comment":
      return "comment"
    case "assigned":
      return "assigned"
    case "mention_description":
      return "mention_description"
    case "agent_question":
    case "agent_done":
    case "agent_failed":
      return "agent"
    case "workflow":
    case "workflow_failed":
    case "workflow_ask":
      return "workflow"
    case "client_email":
      return "email"
  }
}

/** Structural minimum groupInbox needs — the enriched query row satisfies it. */
export type InboxRowBase = {
  _id: string
  type: NotificationType
  inboxState: "unread" | "read" | "archived" | "snoozed"
  createdAt: number
  previewText: string
  /** Null when it is about a comment on a page, or about something a workflow runs for. */
  taskId: string | null
  commentId?: string | null
  /** The client's email it is about, for whoever may open its thread. */
  mail?: { docId: string; messageId: string } | null
  taskTitle: string
  /** Thread and comment are null on a row about an agent's work asked for in the text. */
  page?: { docId: string; title: string; kind: "page" | "brief"; threadId: string | null; commentId: string | null } | null
  /** Set instead of a task or page when a workflow runs for something else; `path` is its page, null when there is none to open. */
  about?: { title: string; path: string | null } | null
  parentTitle?: string | null
  actorId: string
  actorName: string
  actorImageUrl?: string | null
  actorIsAgent?: boolean
  /** Set when a workflow wrote it: its name is the actor's, its id tells two workflows of one owner apart. */
  workflowId?: string | null
}

export type InboxActor = {
  actorId: string
  actorName: string
  actorImageUrl?: string | null
  actorIsAgent?: boolean
  /** A workflow has an icon, not the face of its owner. */
  isWorkflow: boolean
}

export type InboxGroup<R extends InboxRowBase> = {
  key: string // `${taskId, threadId, docId or title}:${typeClass}`, and per state and agent for an agent's work — unique within a section
  taskId: R["taskId"]
  /** Of the task, the page or what the workflow ran for. */
  title: string
  typeClass: TypeClass
  /** The newest row — drives sentence type, preview, timestamp, deep-link. */
  latest: R
  /** Unique actors in recency order (stacked avatars: max 3 + "+N"). */
  actors: InboxActor[]
  unread: boolean
  /** All member row ids — group actions apply mutations to all of them. */
  memberIds: R["_id"][]
  unreadMemberIds: R["_id"][]
}

export type WeekSection<R extends InboxRowBase> = {
  key: string // Monday-of-week YYYY-MM-DD
  label: string
  groups: InboxGroup<R>[]
}

/**
 * Group rows (already sorted desc by createdAt) into week sections of
 * (task or thread, typeClass) groups; an agent's work also by agent and state.
 * `now` is injected for testability.
 */
export function groupInbox<R extends InboxRowBase>(
  rows: R[],
  timezone: string,
  now: number,
): WeekSection<R>[] {
  const today = todayInTimezone(timezone, new Date(now))
  const thisMonday = mondayOfWeek(today)
  const lastMonday = mondayOfWeek(addDaysYmd(thisMonday, -7))

  const sections: WeekSection<R>[] = []
  const sectionByKey = new Map<string, WeekSection<R>>()
  const groupByKey = new Map<string, InboxGroup<R>>()

  for (const row of rows) {
    const day = todayInTimezone(timezone, new Date(row.createdAt))
    const weekKey = bucketKey(day, "week")

    let section = sectionByKey.get(weekKey)
    if (!section) {
      section = {
        key: weekKey,
        label:
          weekKey === thisMonday
            ? "This week"
            : weekKey === lastMonday
              ? "Last week"
              : bucketLabel(weekKey, "week", timezone),
        groups: [],
      }
      sectionByKey.set(weekKey, section)
      sections.push(section)
    }

    const about = `${row.page ? (row.page.threadId ?? row.page.docId) : (row.taskId ?? row.about?.title)}:${typeClass(row.type)}`
    // A sentence about an agent's work is true of one agent and one state. A person's own apps share its id, not their name.
    // The same goes for a workflow; an assignment by one stays with the other assignments.
    const key =
      typeClass(row.type) === "agent"
        ? `${about}:${row.type}:${row.actorId}:${row.actorName}`
        : typeClass(row.type) === "workflow"
          ? `${about}:${row.type}:${row.workflowId}`
          : about
    const groupKey = `${weekKey}:${key}`
    let group = groupByKey.get(groupKey)
    if (!group) {
      group = {
        key,
        taskId: row.taskId,
        title: row.page ? docLabel(row.page) : (row.about?.title ?? row.taskTitle),
        typeClass: typeClass(row.type),
        latest: row, // rows arrive desc — first seen is the newest
        actors: [],
        unread: false,
        memberIds: [],
        unreadMemberIds: [],
      }
      groupByKey.set(groupKey, group)
      section.groups.push(group)
    }

    group.memberIds.push(row._id)
    if (row.inboxState === "unread") {
      group.unread = true
      group.unreadMemberIds.push(row._id)
    }
    const actorId = row.workflowId ?? row.actorId
    if (!group.actors.some((a) => a.actorId === actorId)) {
      group.actors.push({
        actorId,
        actorName: row.actorName,
        actorImageUrl: row.actorImageUrl,
        actorIsAgent: row.actorIsAgent,
        isWorkflow: Boolean(row.workflowId),
      })
    }
  }

  return sections
}

/**
 * Row sentence: verb phrase between the actor names and the task or page title.
 * The comment class narrows by the group's LATEST row type.
 */
export function groupVerb<R extends InboxRowBase>(group: InboxGroup<R>): string {
  switch (group.typeClass) {
    case "assigned":
      return "assigned you to"
    case "mention_description":
      return "mentioned you in"
    case "agent":
      switch (group.latest.type) {
        case "agent_question":
          return "asked you in"
        case "agent_done":
          return "finished"
        default:
          return "did not respond on"
      }
    case "workflow":
      switch (group.latest.type) {
        case "workflow_failed":
          return "got stuck on"
        case "workflow_ask":
          return "has an email for your OK about"
        default:
          return "has a message about"
      }
    case "email":
      return "added a client email to"
    case "comment":
      switch (group.latest.type) {
        case "mention_comment":
          return "mentioned you in"
        case "comment_reply":
          // On a page everyone in the thread gets the answers, not only its author.
          return group.latest.page ? "replied in" : "replied to your comment in"
        default:
          return "commented in"
      }
  }
}

/** After the two names a row has room for: " and 2 others". */
export function otherActors(count: number): string {
  const others = count - 2
  return others <= 0 ? "" : ` and ${others} ${others === 1 ? "other" : "others"}`
}

function addDaysYmd(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}
