"use client"

import { useState } from "react"
import { AlertCircle, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DailyNotesEditor } from "@/components/my-tasks/daily-notes-editor"
import { WeekStrip } from "@/components/my-tasks/week-strip"
import { formatNoteDateHeading } from "@/lib/daily-notes-helpers"
import { cn } from "@/lib/utils"

export type SaveStatus = "idle" | "saving" | "saved" | "error"

/**
 * Daily Notes as a page of a diary: the week along the top, ruled paper below
 * it. Today's own page needs no heading, the day stands beside it; an earlier
 * day, or another person's notes, say so on the first line.
 */
export function DailyNotesPanel({
  today,
  date,
  written,
  content,
  isLoading = false,
  ownerName = null,
  saveStatus,
  onContentChange,
  onDateChange,
}: {
  today: string
  date: string
  /** Days of the shown week with something on them. */
  written: ReadonlySet<string>
  content: string | null
  /** The note of the day is not here yet: what is typed now would be written over it. */
  isLoading?: boolean
  /** Whose notes these are, when they are not the reader's own. */
  ownerName?: string | null
  saveStatus: SaveStatus
  onContentChange: (json: string) => void
  onDateChange: (date: string) => void
}) {
  /** Which way the page was last turned; the day changing by itself at midnight turns nothing. */
  const [turned, setTurned] = useState<"back" | "forward" | null>(null)
  const turnTo = (day: string) => {
    if (day === date) return
    setTurned(day < date ? "back" : "forward")
    onDateChange(day)
  }
  const heading = [ownerName, date === today ? null : formatNoteDateHeading(date, today)].filter(Boolean).join(" · ")

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <WeekStrip date={date} today={today} written={written} onDateChange={turnTo} />
      {heading ? (
        <div className="flex h-11 shrink-0 items-end justify-between gap-2 pr-4 pl-7">
          <h3 className="truncate text-ui leading-7 text-muted-foreground">{heading}</h3>
          {date === today ? null : (
            <Button type="button" variant="quiet" size="sm" onClick={() => turnTo(today)}>
              Today
            </Button>
          )}
        </div>
      ) : null}
      {/* A day is its own page and editor: one that has the focus keeps its text, and would write it on the next day. */}
      <div
        key={date}
        aria-busy={isLoading}
        className={cn(
          "ruled-page mt-2 flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto",
          turned && "animate-in duration-200 fade-in-0 motion-reduce:animate-none",
          turned === "back" && "slide-in-from-left-2",
          turned === "forward" && "slide-in-from-right-2",
        )}
      >
        {isLoading ? null : <DailyNotesEditor content={content} onChange={onContentChange} />}
      </div>
      <SaveStatusIndicator status={saveStatus} />
    </div>
  )
}

function SaveStatusIndicator({ status }: { status: SaveStatus }) {
  if (status === "idle") return null
  return (
    <span
      role="status"
      className={cn(
        "pointer-events-none absolute right-3 bottom-2 flex items-center gap-1 rounded-sm bg-card px-1.5 py-0.5 text-2xs",
        status === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {status === "saving" && "Saving…"}
      {status === "saved" && <><Check className="size-3" />Saved</>}
      {status === "error" && <><AlertCircle className="size-3" />Failed to save</>}
    </span>
  )
}
