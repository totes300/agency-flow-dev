"use client"

import { useCallback, useRef, useState } from "react"
import Link from "next/link"
import { useOrganization } from "@clerk/nextjs"
import { useConvexAuth, useQuery } from "convex/react"
import { CheckIcon, ClockIcon, ExternalLinkIcon, MoreHorizontalIcon, PauseIcon, PlayIcon, SquareIcon, Trash2Icon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { useStartTimer, useStopTimer } from "@/components/task-view/use-toggle-task-timer"
import { SavedEntry, type SavedEntryHandle } from "@/components/timer/saved-entry"
import { StaleTimer } from "@/components/timer/stale-timer"
import { TodayTasks } from "@/components/timer/today-tasks"
import type { TimerState } from "@/components/timer-provider"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatHoursShort, formatMinutesPlain } from "@/lib/format"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { useOrgToday } from "@/lib/hooks/use-today"
import { useTimer } from "@/lib/hooks/use-timer"
import { buildTaskDeepLink } from "@/lib/task-detail"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { formatClock } from "@/lib/workday"

/** A session this long was perhaps forgotten (TIMER_STALE_MS in convex/lib/timer.ts). */
const STALE_MS = 8 * 60 * 60 * 1000

/**
 * The person's timer, at the right end of the header on every page: the task
 * and the running time, pause and stop. It is the one place that shows
 * seconds. Without a timer it is the time saved today. Its panel holds today's
 * tasks, the entry a stop just saved, or the question about a forgotten timer.
 */
export function HeaderTimer() {
  const { organization } = useOrganization()
  const { isAuthenticated } = useConvexAuth()
  const { timerState, elapsedMs, stopTimer, pauseTimer, resumeTimer, discardTimer, pendingStopResult, setPendingStopResult } = useTimer()
  const { timezone } = useOrgTimezone()
  const date = useOrgToday()
  const today = useQuery(api.timeEntries.listToday, isAuthenticated && organization && date ? { date } : "skip")
  const stop = useStopTimer()
  const start = useStartTimer()

  const [panelOpen, setPanelOpen] = useState(false)
  /** The forgotten timer the person said to leave running. */
  const [keptTaskId, setKeptTaskId] = useState<Id<"tasks"> | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // Another timer, or none: the answer was about the last one.
  if (keptTaskId !== null && keptTaskId !== timerState?.taskId) setKeptTaskId(null)
  const chipRef = useRef<HTMLDivElement>(null)
  const savedRef = useRef<SavedEntryHandle>(null)
  const noteRef = useRef<HTMLInputElement>(null)
  /** What had the focus before the panel opened by itself. */
  const focusBefore = useRef<Element | null>(null)

  const saved = pendingStopResult?.entryId ? pendingStopResult : null
  const stale = timerState !== null && elapsedMs >= STALE_MS
  const asksStale = stale && keptTaskId !== timerState.taskId
  const open = saved !== null || panelOpen || asksStale

  const closePanel = useCallback(() => setPanelOpen(false), [])
  const continueTask = useCallback(
    (taskId: Id<"tasks">) => {
      setPanelOpen(false)
      void start(taskId)
    },
    [start],
  )

  const totalToday = today?.reduce((sum, e) => sum + e.durationMinutes, 0) ?? 0
  if (!timerState && !saved && totalToday === 0) return null

  function onOpenChange(next: boolean) {
    if (next) return setPanelOpen(true)
    // Closing keeps what was typed; the panel goes once that is saved.
    if (saved) return savedRef.current?.close()
    setPanelOpen(false)
    if (stale) setKeptTaskId(timerState.taskId)
  }

  async function run(action: () => Promise<void>, failed: string) {
    try {
      await action()
    } catch (err) {
      toastError(err, failed)
    }
  }

  const savedRow = saved ? today?.find((e) => e._id === saved.entryId) : undefined
  const running = timerState?.status === "running"

  return (
    <>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverAnchor asChild>
          <div ref={chipRef} data-slot="header-timer" className={cn("flex shrink-0 items-center rounded-md", timerState && "surface-float pr-0.5")}>
            {timerState ? (
              <>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-2 font-normal"
                    aria-label={`Timer on ${timerState.taskName}, ${running ? "running" : "paused"}, ${formatHoursShort(Math.floor(elapsedMs / 60_000))}`}
                  >
                    <Dot size="sm" tone={stale ? "warning" : running ? "primary" : "empty"} breathing={running && !stale} />
                    <span className="max-w-52 truncate max-md:hidden">{timerState.taskName}</span>
                    <Clock elapsedMs={elapsedMs} running={running} />
                  </Button>
                </PopoverTrigger>
                <ChipButton
                  label={running ? "Pause timer" : "Resume timer"}
                  onClick={() => void run(running ? pauseTimer : resumeTimer, running ? "Failed to pause" : "Failed to resume")}
                >
                  {running ? <PauseIcon fill="currentColor" strokeWidth={0} /> : <PlayIcon fill="currentColor" strokeWidth={0} />}
                </ChipButton>
                <ChipButton label="Stop timer" onClick={() => void run(stop, "Failed to stop timer")}>
                  <SquareIcon fill="currentColor" strokeWidth={0} />
                </ChipButton>
              </>
            ) : (
              <PopoverTrigger asChild>
                <Button variant="quiet" size="sm" className="font-normal tabular-nums">
                  {saved ? <CheckIcon className="text-success" /> : <ClockIcon />}
                  {saved ? "Saved" : `${formatHoursShort(totalToday)} today`}
                </Button>
              </PopoverTrigger>
            )}
          </div>
        </PopoverAnchor>

        <PopoverContent
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="w-80 max-w-(--radix-popover-content-available-width) gap-0 p-0"
          aria-label={saved ? "Saved time" : "Timer"}
          onOpenAutoFocus={(e) => {
            focusBefore.current = null
            if (panelOpen) return
            // It opened by itself: a saved entry takes a note right away, a question waits.
            e.preventDefault()
            focusBefore.current = document.activeElement
            if (saved) noteRef.current?.focus()
          }}
          onCloseAutoFocus={(e) => {
            const before = focusBefore.current
            if (!before) return
            e.preventDefault()
            if (document.activeElement === document.body && before instanceof HTMLElement && before.isConnected) before.focus()
          }}
          onInteractOutside={(e) => {
            // A click somewhere else is no answer to the question about a forgotten timer.
            if (asksStale && !saved) return e.preventDefault()
            // Pause and stop belong to the panel; an entry being edited is saved first.
            if (!saved && e.target instanceof Node && chipRef.current?.contains(e.target)) e.preventDefault()
          }}
        >
          {saved ? (
            <SavedEntry
              key={saved.entryId}
              ref={savedRef}
              noteRef={noteRef}
              result={saved}
              timeSpan={
                savedRow
                  ? `${formatClock(savedRow.startedAt, timezone)}–${formatClock(savedRow.startedAt + savedRow.durationMinutes * 60_000, timezone)}`
                  : undefined
              }
              onDone={() => {
                setPendingStopResult(null)
                setPanelOpen(false)
              }}
            />
          ) : (
            <>
              {timerState ? (
                <TimerTask timer={timerState} onOpenTask={closePanel} onDiscard={() => { setPanelOpen(false); setConfirmDiscard(true) }} />
              ) : null}
              {stale && timerState ? (
                <StaleTimer
                  elapsedMs={elapsedMs}
                  since={running && timerState.accumulatedMs === 0 && timerState.startedAt ? formatClock(timerState.startedAt, timezone) : undefined}
                  onKeep={() => onOpenChange(false)}
                  onSave={async (minutes) => {
                    const result = await stopTimer({ overrideMinutes: minutes })
                    if (result?.entryId) setPendingStopResult(result)
                  }}
                />
              ) : today && totalToday > 0 ? (
                <div className={cn(timerState && "border-t border-border-subtle")}>
                  <TodayTasks entries={today} runningTaskId={timerState?.taskId ?? null} onStart={continueTask} onOpenTask={closePanel} />
                </div>
              ) : null}
            </>
          )}
        </PopoverContent>
      </Popover>

      <ConfirmDialog
        open={confirmDiscard && timerState !== null}
        onOpenChange={setConfirmDiscard}
        title="Discard timer?"
        description={`${formatHoursShort(Math.max(1, Math.floor(elapsedMs / 60_000)))} on “${timerState?.taskName}” will be permanently lost.`}
        confirmLabel="Discard"
        cancelLabel="Keep timer"
        variant="destructive"
        onConfirm={() => void run(discardTimer, "Failed to discard timer")}
      />
    </>
  )
}

function Clock({ elapsedMs, running }: { elapsedMs: number; running: boolean }) {
  const seconds = Math.floor(elapsedMs / 1000)
  return (
    <span className={cn("tabular-nums", running ? "font-medium" : "text-muted-foreground")}>
      {formatMinutesPlain(Math.floor(seconds / 60))}
      <span className="font-normal text-muted-foreground">:{String(seconds % 60).padStart(2, "0")}</span>
    </span>
  )
}

function ChipButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="quiet" size="icon-xs" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** What the timer is on, and what else can be done with it. */
function TimerTask({
  timer,
  onOpenTask,
  onDiscard,
}: {
  timer: NonNullable<TimerState>
  onOpenTask: () => void
  onDiscard: () => void
}) {
  const href = buildTaskDeepLink(timer.taskId)
  const where = [timer.clientName, timer.projectName].filter(Boolean).join(" / ")
  return (
    <div className="flex items-start gap-1 py-2.5 pr-2 pl-3.5">
      <div className="min-w-0 flex-1">
        <Link href={href} onClick={onOpenTask} className="rounded-xs text-ui font-medium hover:underline focus-ring">
          {timer.taskName}
        </Link>
        {where ? <p className="truncate text-xs text-muted-foreground">{where}</p> : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="quiet" size="icon-xs" aria-label="Timer actions">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem asChild>
            <Link href={href} onClick={onOpenTask}>
              <ExternalLinkIcon />
              Open task
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onDiscard}>
            <Trash2Icon />
            Discard timer
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
