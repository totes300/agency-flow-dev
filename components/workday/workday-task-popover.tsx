"use client"

import { useMemo } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { WorkdayBox } from "@/convex/workday"
import { Dot } from "@/components/ui/dot"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"

const HOVER_OPEN_DELAY_MS = 200
const HOVER_CLOSE_DELAY_MS = 80

function buildHHMMFormatter(timezone: string | undefined): (ms: number) => string {
  // Intl handles the IANA tz; falling back to local for the brief window before
  // orgSettings loads keeps render stable instead of flashing dashes.
  const fmt = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timezone ? { timeZone: timezone } : {}),
  })
  return (ms) => fmt.format(new Date(ms))
}

export function WorkdayTaskPopover({
  box,
  onOpenTask,
  children,
}: {
  box: WorkdayBox
  onOpenTask: () => void
  children: React.ReactNode
}) {
  const meta = [box.projectName, box.categoryName].filter(Boolean).join(" · ")

  // Convex dedupes this subscription with the page's own load — no extra round-trip.
  const { isAuthenticated } = useConvexAuth()
  const orgSettings = useQuery(api.orgSettings.get, isAuthenticated ? {} : "skip")
  const formatHHMM = useMemo(
    () => buildHHMMFormatter(orgSettings?.timezone),
    [orgSettings?.timezone],
  )

  return (
    <HoverCard openDelay={HOVER_OPEN_DELAY_MS} closeDelay={HOVER_CLOSE_DELAY_MS}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent
        align="start"
        side="right"
        sideOffset={6}
        className="w-90 p-0"
      >
        <div className="flex items-start gap-2 px-3.5 pb-2.5 pt-3">
          <Dot hue={box.categoryColor} className="mt-1" />
          <div className="min-w-0 flex-1">
            <div className="text-ui font-semibold leading-tight text-foreground">
              {box.taskTitle}
            </div>
            {meta && (
              <div className="mt-0.5 truncate text-xs leading-snug text-muted-foreground">
                {meta}
              </div>
            )}
          </div>
        </div>

        <ul className="border-t border-border py-1">
          {box.entries.map((e) => {
            const start = formatHHMM(e.startedAt)
            const end = formatHHMM(e.startedAt + e.durationMinutes * 60_000)
            return (
              <li key={e._id}>
                <button
                  type="button"
                  onClick={(ev) => {
                    ev.stopPropagation()
                    onOpenTask()
                  }}
                  className={cn(
                    "grid w-full items-center gap-3 px-3.5 py-1.5 text-left text-xs focus-ring",
                    "transition-colors hover:bg-muted-subtle",
                  )}
                  style={{ gridTemplateColumns: "auto auto 1fr auto" }}
                >
                  <span className="tabular-nums text-foreground">
                    {start}–{end}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatHoursShort(e.durationMinutes)}
                  </span>
                  <span className="truncate text-foreground">
                    {e.note ?? ""}
                  </span>
                  <Dot
                    size="sm"
                    tone={e.isBillable ? "success" : "empty"}
                    title={e.isBillable ? "Billable" : "Non-billable"}
                    aria-label={e.isBillable ? "Billable" : "Non-billable"}
                  />
                </button>
              </li>
            )
          })}
        </ul>

        <div className="flex items-center justify-between border-t border-border bg-muted-subtle px-3.5 py-2 text-xs">
          <span className="text-muted-foreground">Total today</span>
          <span className="font-semibold tabular-nums text-foreground">
            {formatHoursShort(box.totalMinutes)}
          </span>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
