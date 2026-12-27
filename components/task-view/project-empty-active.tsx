"use client"

import { CircleCheckIcon, ListTodoIcon } from "lucide-react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { ComposeIcon } from "@/components/icons/nav-icons"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"

export type ProjectTaskTotals = FunctionReturnType<typeof api.tasks.queries.projectTaskTotals>

export type EmptyActiveCopy = {
  title: string
  description: string
  /** Where the button leads: another tab of the project, or a new task. */
  action: "all" | "backlog" | "create"
  finished?: boolean
}

const tasks = (n: number) => (n === 1 ? "1 task" : `${n} tasks`)

/**
 * Why a project's Active tab is empty, and where its tasks are. Members see
 * their own tasks only, so for them it never speaks for the whole project.
 * Null = nothing certain to say.
 */
export function emptyActiveCopy(totals: ProjectTaskTotals, isAdmin: boolean): EmptyActiveCopy | null {
  const { active, backlog, completed, canceled, truncated } = totals
  if (active > 0) return null
  const closed = completed + canceled

  if (backlog > 0) {
    const mine = isAdmin ? tasks(backlog) : `${backlog} of your tasks`
    const waiting = `${mine} ${backlog === 1 ? "is" : "are"} waiting in the backlog`
    return {
      title: isAdmin ? "Nothing active right now" : "Nothing active for you right now",
      description: truncated
        ? isAdmin
          ? "There are tasks waiting in the backlog."
          : "You have tasks waiting in the backlog."
        : completed > 0
          ? `${waiting}, ${completed} ${completed === 1 ? "is" : "are"} done.`
          : `${waiting}.`,
      action: "backlog",
    }
  }

  if (closed > 0) {
    const state = canceled === 0 ? "done" : completed === 0 ? "canceled" : "closed"
    const whose = isAdmin ? "" : "your "
    return {
      title: truncated
        ? isAdmin
          ? "No open tasks"
          : "No open tasks for you"
        : closed === 1
          ? `${isAdmin ? "The only task" : "Your only task"} is ${state}`
          : `All ${whose}${closed} tasks are ${state}`,
      description: "Active only shows open tasks.",
      action: "all",
      finished: true,
    }
  }

  return isAdmin
    ? { title: "No tasks yet", description: "Create the first task of this project.", action: "create" }
    : { title: "No tasks for you here", description: "Tasks of this project you can see show up here.", action: "create" }
}

/** The empty Active tab of a project: says why it is empty and leads to the tasks. */
export function ProjectEmptyActive({
  projectId,
  isAdmin,
  onShowView,
  onCreate,
  fallback,
}: {
  projectId: Id<"projects">
  isAdmin: boolean
  onShowView: (view: "all" | "backlog") => void
  onCreate: () => void
  /** Shown when the totals cannot be read or say nothing certain. */
  fallback: React.ReactNode
}) {
  const { data, error } = useOptionalQuery(api.tasks.queries.projectTaskTotals, { projectId })
  if (error) return fallback
  if (!data) return null
  const copy = emptyActiveCopy(data, isAdmin)
  if (!copy) return fallback
  const { action } = copy
  return (
    <EmptyState
      className="h-full"
      icon={copy.finished ? CircleCheckIcon : ListTodoIcon}
      title={copy.title}
      description={copy.description}
      action={
        action === "create" ? (
          <Button variant="outline" size="sm" onClick={onCreate}>
            <ComposeIcon data-icon="inline-start" />
            New task
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => onShowView(action)}>
            {action === "all" ? "Show all tasks" : "Open backlog"}
          </Button>
        )
      }
    />
  )
}
