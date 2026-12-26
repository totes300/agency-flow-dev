"use client"

import { memo, useMemo } from "react"
import Link from "next/link"
import { PlayIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "@/components/ui/button"
import { formatHoursShort } from "@/lib/format"
import { buildTaskDeepLink } from "@/lib/task-detail"

type TodayEntry = { taskId: Id<"tasks">; taskName: string; durationMinutes: number }

/** The person's saved time today, one line per task, latest first. Play goes on with a task. */
export const TodayTasks = memo(function TodayTasks({
  entries,
  runningTaskId,
  onStart,
  onOpenTask,
}: {
  entries: readonly TodayEntry[]
  runningTaskId: Id<"tasks"> | null
  onStart: (taskId: Id<"tasks">) => void
  onOpenTask: () => void
}) {
  const tasks = useMemo(() => {
    const byTask = new Map<Id<"tasks">, TodayEntry>()
    for (const { taskId, taskName, durationMinutes } of entries) {
      byTask.set(taskId, { taskId, taskName, durationMinutes: durationMinutes + (byTask.get(taskId)?.durationMinutes ?? 0) })
    }
    return [...byTask.values()]
  }, [entries])
  const total = tasks.reduce((sum, t) => sum + t.durationMinutes, 0)

  if (tasks.length === 0) return null
  return (
    <section className="flex flex-col gap-0.5 p-1.5" aria-label="Today">
      <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
        <h3>Today</h3>
        <span className="tabular-nums">{formatHoursShort(total)}</span>
      </div>
      <ul className="max-h-60 overflow-y-auto">
        {tasks.map((task) => (
          <li key={task.taskId} className="group/row flex h-8 items-center gap-1 rounded-md pr-2 pl-2 text-ui hover:bg-muted">
            <Link
              href={buildTaskDeepLink(task.taskId)}
              onClick={onOpenTask}
              className="min-w-0 flex-1 truncate rounded-xs focus-ring"
              title={task.taskName}
            >
              {task.taskName}
            </Link>
            {task.taskId !== runningTaskId ? (
              <Button
                variant="quiet"
                size="icon-xs"
                className="reveal group-hover/row:opacity-100"
                aria-label={`Start timer on ${task.taskName}`}
                onClick={() => onStart(task.taskId)}
              >
                <PlayIcon fill="currentColor" strokeWidth={0} />
              </Button>
            ) : null}
            <span className="shrink-0 text-muted-foreground tabular-nums">{formatHoursShort(task.durationMinutes)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
})
