"use client"

import { useEffect, useRef, type KeyboardEvent } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatNoteDateHeading } from "@/lib/daily-notes-helpers"
import { addDaysYmd, mondayOfYmd } from "@/lib/planner"
import { cn } from "@/lib/utils"

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

/**
 * The week of `date` along the top of the diary, a mark under the days that
 * were written on. The arrows turn a week, ← and → a day; no day after today.
 */
export function WeekStrip({
  date,
  today,
  written,
  onDateChange,
}: {
  date: string
  today: string
  /** Days of this week with something on them. */
  written: ReadonlySet<string>
  onDateChange: (date: string) => void
}) {
  const daysRef = useRef<HTMLDivElement>(null)
  const byKey = useRef(false)
  const monday = mondayOfYmd(date)

  // The day may stand in another week, whose buttons are there only now.
  useEffect(() => {
    if (!byKey.current) return
    byKey.current = false
    daysRef.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.focus()
  }, [date])

  const goTo = (day: string) => onDateChange(day > today ? today : day)
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    // With a modifier it is the browser's: back, forward.
    if (!step || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    const day = addDaysYmd(date, step)
    if (day > today) return
    byKey.current = true
    onDateChange(day)
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5 border-b border-border px-2 py-3">
      <Button type="button" variant="quiet" size="icon-xs" aria-label="Previous week" onClick={() => goTo(addDaysYmd(date, -7))}>
        <ChevronLeft className="size-3" />
      </Button>
      <div ref={daysRef} role="group" aria-label="Day" className="flex min-w-0 flex-1 gap-0.5" onKeyDown={onKeyDown}>
        {WEEKDAYS.map((weekday, i) => {
          const day = addDaysYmd(monday, i)
          const hasNotes = written.has(day)
          return (
            <button
              key={weekday}
              type="button"
              aria-label={`${formatNoteDateHeading(day, today)}${hasNotes ? ", has notes" : ""}`}
              aria-pressed={day === date}
              aria-current={day === today ? "date" : undefined}
              tabIndex={day === date ? 0 : -1}
              disabled={day > today}
              onClick={() => onDateChange(day)}
              className="focus-ring flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg pt-1.5 pb-1 text-2xs text-muted-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {weekday}
              <span className={cn("text-line leading-5 text-foreground tabular-nums", day === date ? "font-semibold" : "font-medium")}>
                {Number(day.slice(8))}
              </span>
              <span className={cn("size-1 rounded-full", hasNotes && "bg-subtle-foreground")} />
            </button>
          )
        })}
      </div>
      <Button
        type="button"
        variant="quiet"
        size="icon-xs"
        aria-label="Next week"
        disabled={addDaysYmd(monday, 7) > today}
        onClick={() => goTo(addDaysYmd(date, 7))}
      >
        <ChevronRight className="size-3" />
      </Button>
    </div>
  )
}
