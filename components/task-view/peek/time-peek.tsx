"use client"

import type { ReactNode } from "react"
import { api } from "@/convex/_generated/api"
import { splitTime, type TimePreview } from "@/components/task-view/peek/peek-model"
import { PeekShell, type ShellProps } from "@/components/task-view/peek/peek-shell"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { Dot } from "@/components/ui/dot"
import { formatMinutes, formatRecentDate } from "@/lib/format"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useTimerActions, useTimerTick } from "@/lib/hooks/use-timer"
import { cn } from "@/lib/utils"

type Props = ShellProps & {
  row: TaskRowModel
  today: string
  /** Members only get their own entries, so the card says "by you". */
  isAdmin: boolean
}

/**
 * What the row's time is made of. It never says whose an entry is: that is the
 * project's Time tab. The running timer is a row like the others.
 */
export function TimePeek(props: Props) {
  const { data } = useOptionalQuery(api.timeEntries.taskPreview, { taskId: props.row.task._id })
  const { isRunningOn } = useTimerActions()
  if (!data) return null
  return isRunningOn(props.row.task._id) ? <WithTimer {...props} data={data} /> : <TimeCard {...props} data={data} timerMinutes={null} />
}

/** Apart, so that only a card with a running timer follows the clock. */
function WithTimer(props: Props & { data: TimePreview }) {
  const { elapsedMs } = useTimerTick()
  return <TimeCard {...props} timerMinutes={Math.floor(elapsedMs / 60_000)} />
}

function TimeCard({ row, today, isAdmin, data, timerMinutes, ...shell }: Props & { data: TimePreview; timerMinutes: number | null }) {
  const { shown, earlierCount, earlierMinutes } = splitTime(data, timerMinutes !== null)
  if (data.count === 0 && timerMinutes === null) return null
  return (
    <PeekShell {...shell}>
      <p className="flex items-baseline gap-1.5 border-b border-border-subtle pb-2 text-xs leading-5">
        <span className="text-ui font-medium text-foreground">{formatMinutes(data.minutes + (timerMinutes ?? 0))}</span>
        {isAdmin ? "tracked" : "by you"}
      </p>
      <ul className="-mb-1.25 pt-1.25">
        {timerMinutes !== null ? (
          <TimeRow
            label={row.workCategory?.name ?? "Timer"}
            isNote={false}
            minutes={timerMinutes}
            when={
              <span className="flex items-center gap-1.25 text-primary">
                <Dot size="sm" tone="primary" breathing />
                Now
              </span>
            }
          />
        ) : null}
        {shown.map((entry) => (
          <TimeRow
            key={entry._id}
            label={entry.note ?? entry.category ?? "No note"}
            isNote={entry.note !== null}
            minutes={entry.minutes}
            when={formatRecentDate(entry.date, today)}
          />
        ))}
        {earlierCount > 0 ? <TimeRow label={`${earlierCount} earlier`} isNote={false} isRest minutes={earlierMinutes} /> : null}
      </ul>
    </PeekShell>
  )
}

function TimeRow({
  label,
  isNote,
  isRest = false,
  when,
  minutes,
}: {
  label: string
  /** Somebody's own words; what stands in for them is muted. */
  isNote: boolean
  /** The entries that did not fit, as one. */
  isRest?: boolean
  when?: ReactNode
  minutes: number
}) {
  return (
    <li className="flex h-6.5 items-center gap-2">
      <span className={cn("min-w-0 flex-1 truncate", isNote && "text-foreground")}>{label}</span>
      {when ? <span className="shrink-0 text-xs">{when}</span> : null}
      <span className={cn("min-w-9.5 shrink-0 text-right", !isRest && "text-foreground")}>{formatMinutes(minutes)}</span>
    </li>
  )
}
