"use client"

import type { FunctionReturnType } from "convex/server"
import { AgentMark, isFailedRun, workerName } from "@/components/agents/runs"
import { UserAvatar } from "@/components/user-avatar"
import type { api } from "@/convex/_generated/api"
import { commentHref, docHref, UNTITLED } from "@/lib/docs/places"
import { formatRelativeTime } from "@/lib/format"
import { buildTaskDeepLink } from "@/lib/task-detail"
import { cn } from "@/lib/utils"

export type NeedsMeRun = FunctionReturnType<typeof api.agents.runs.needsMe>[number]

/** Where to answer it, look at the result or try again: the task or page, at the comment. */
export function needHref({ item, commentId, docCommentId }: NeedsMeRun): string {
  if (item.type === "task") return buildTaskDeepLink(item.id, commentId)
  return docCommentId ? commentHref(item.id, docCommentId) : docHref(item.id)
}

/** Work of an agent that waits for the reader: its question, a result to review, or that it failed. It stays until that is settled, read or not. */
export function NeedsMeRow({ run, isActive, onOpen }: { run: NeedsMeRun; isActive: boolean; onOpen: (run: NeedsMeRun) => void }) {
  const failed = isFailedRun(run)
  const done = run.state === "done"
  const name = workerName(run)
  return (
    <button
      type="button"
      onClick={() => onOpen(run)}
      className={cn("flex w-full items-start gap-3 rounded-md p-2 text-left hover:bg-accent focus-ring", isActive && "bg-accent")}
    >
      <UserAvatar name={name} imageUrl={run.agent.agentId ? run.agent.imageUrl : null} size="sm" isAgent className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm leading-snug break-words">
          <span className="font-medium">
            {name} <AgentMark />
          </span>{" "}
          <span className={failed ? "text-destructive" : "text-muted-foreground"}>{failed ? "did not respond on" : done ? "finished" : "has a question in"}</span>{" "}
          <span className="font-medium">{run.item.title || UNTITLED}</span>
          {done ? <span className="text-muted-foreground">, ready for review</span> : null}
        </span>
        {run.detail ? <span className="line-clamp-2 text-xs text-muted-foreground">{run.detail}</span> : null}
        <span className="text-xs text-muted-foreground">{formatRelativeTime(run.since)}</span>
      </span>
    </button>
  )
}
