"use client"

import { useTimer } from "@/lib/hooks/use-timer"
import { useUser } from "@clerk/nextjs"
import { formatHoursShort } from "@/lib/format"
import { CircleDotIcon, ClockIcon } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { UserAvatar } from "@/components/user-avatar"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"

type TodayEntry = {
  _id: string
  taskName: string
  durationMinutes: number
  note?: string
  isBillable: boolean
}

export function ActiveTimerBanner() {
  const { timerState, formattedTime } = useTimer()
  if (!timerState) return null

  return (
    <Alert variant="destructive" role="status">
      <CircleDotIcon aria-hidden />
      <AlertDescription>
        <span className="mr-2 font-medium text-destructive">Recording</span>
        {timerState.taskName}
      </AlertDescription>
      <AlertAction className="tabular-nums">{formattedTime}</AlertAction>
    </Alert>
  )
}

export function TodayEntries({ entries }: { entries: TodayEntry[] }) {
  const { user } = useUser()

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={ClockIcon}
        title="No entries yet today"
        description="Start a timer or log time manually to see entries here."
      />
    )
  }

  const userName = user?.fullName ?? user?.firstName ?? ""

  return (
    <div className="flex flex-col">
      {entries.map((entry) => (
        <div
          key={entry._id}
          className="flex items-center gap-3 rounded-lg px-2 py-2.5"
        >
          <UserAvatar name={userName} imageUrl={user?.imageUrl} />
          <div className="flex flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground">{entry.taskName}</span>
            {entry.note && (
              <span className="text-xs text-muted-foreground">{entry.note}</span>
            )}
          </div>
          {entry.isBillable ? null : <span className="text-xs text-muted-foreground">Non-billable</span>}
          <span className="text-sm tabular-nums">{formatHoursShort(entry.durationMinutes)}</span>
        </div>
      ))}
    </div>
  )
}
