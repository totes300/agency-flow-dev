"use client"

import { useRouter } from "next/navigation"
import type { Id } from "@/convex/_generated/dataModel"
import { api } from "@/convex/_generated/api"
import { isFailedRun, runLabel } from "@/components/agents/runs"
import { Skeleton } from "@/components/ui/skeleton"
import { commentHref, docHref, UNTITLED } from "@/lib/docs/places"
import { formatRelativeTime } from "@/lib/format"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { buildTaskDeepLink } from "@/lib/task-detail"
import { extractErrorMessage } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import type { RunView } from "@/convex/agents/runViews"
import { AgentBox } from "./agent-row"

/** The task or page, at the question or the answer when there is one. */
function runHref({ item, question, answer, thread }: RunView): string {
  const at = question ?? answer
  if (item.type === "task") return buildTaskDeepLink(item.id, at?.commentId ?? thread.commentId)
  return at?.docCommentId ? commentHref(item.id, at.docCommentId) : docHref(item.id)
}

/** What an agent worked on lately, the newest first. Admins only, as its page is. */
export function RecentWork({ agentId }: { agentId: Id<"coworkers"> }) {
  const router = useRouter()
  const { data: runs, error } = useOptionalQuery(api.agents.runs.recentWork, { agentId })
  const note = error
    ? `Couldn't load its work. ${extractErrorMessage(error, "Reload the page to try again.")}`
    : runs?.length === 0
      ? "Nothing yet. Tag it in a comment or assign it a task."
      : null

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-ui font-medium text-muted-foreground">Recent work</h3>
      {note === null && runs === undefined ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : (
        <AgentBox>
          {note ? <p className="px-4 py-3 text-ui text-muted-foreground">{note}</p> : null}
          {runs?.map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => router.push(runHref(run))}
              className="flex w-full items-center gap-3 border-t border-border-subtle px-4 py-3 text-left transition-colors first:border-t-0 hover:bg-muted-subtle focus-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{run.item.title || UNTITLED}</span>
                <span className="truncate text-xs text-muted-foreground">
                  Asked by {run.askedBy.name}, {formatRelativeTime(run.createdAt)}
                </span>
              </span>
              <span className={cn("shrink-0 text-ui", isFailedRun(run) ? "text-destructive" : "text-muted-foreground")}>
                {runLabel(run) ?? (run.state === "done" ? "Done" : "Stopped")}
              </span>
            </button>
          ))}
        </AgentBox>
      )}
    </section>
  )
}
