"use client"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { StatusIcon } from "@/components/icons/status-icon"
import { pickSubtasks, subtaskTone } from "@/components/task-view/peek/peek-model"
import { PeekShell, type ShellProps } from "@/components/task-view/peek/peek-shell"
import type { StatusRef } from "@/components/task-view/row-model"
import { Dot } from "@/components/ui/dot"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { cn } from "@/lib/utils"

/** What is under a folded task, what is new or moving first. As wide as its titles. */
export function SubtasksPeek({
  taskId,
  today,
  statusById,
  ...shell
}: ShellProps & {
  taskId: Id<"tasks">
  today: string
  statusById: ReadonlyMap<Id<"statuses">, StatusRef>
}) {
  const { data } = useOptionalQuery(api.tasks.queries.subtasks, { parentTaskId: taskId, today })
  if (!data || data.rows.length === 0) return null
  const { shown, more } = pickSubtasks(
    data.rows.map(({ _id, title, statusId, statusCategory }) => {
      const status = statusById.get(statusId) ?? null
      const news = data.perUser[_id]
      const hasNews = news !== undefined && (news.hasUnseenChanges || news.unreadComments > 0)
      return { _id, title, status, tone: subtaskTone(statusCategory ?? status?.category ?? null, hasNews) }
    }),
  )
  return (
    <PeekShell {...shell} className="w-max max-w-86 min-w-42 py-2">
      <ul>
        {shown.map(({ _id, title, status, tone }) => (
          <li key={_id} className={cn("flex h-7 items-center gap-2.5", (tone === "news" || tone === "moving") && "text-foreground")}>
            {status ? <SubtaskIcon status={status} /> : null}
            <span className="min-w-0 truncate">{title}</span>
            {tone === "news" ? <Dot size="sm" tone="primary" /> : null}
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="flex h-6.5 items-center pl-6 text-xs">{more} more</p> : null}
    </PeekShell>
  )
}

/** Only a status that is moving has its colour. The others are pale, and what has not started is one plain ring. */
function SubtaskIcon({ status }: { status: StatusRef }) {
  const tone = subtaskTone(status.category, false)
  return (
    <StatusIcon
      icon={tone === "waiting" ? { kind: "ring" } : status.icon}
      color={status.color}
      quiet={tone !== "moving"}
      label={status.name}
    />
  )
}
