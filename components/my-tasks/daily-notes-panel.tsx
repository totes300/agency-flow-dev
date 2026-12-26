"use client"

import { useState, useCallback, useSyncExternalStore } from "react"
import { ChevronLeft, ChevronRight, ChevronsRight, Check, AlertCircle } from "lucide-react"
import { UserAvatar } from "@/components/user-avatar"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { DailyNotesEditor } from "./daily-notes-editor"
import { formatNoteDateHeading, formatLastUpdated, getPrevDay, getNextDay, isToday } from "@/lib/daily-notes-helpers"
import { cn } from "@/lib/utils"

const OPEN_KEY = "daily-notes-panel-open"
const noopSubscribe = () => () => {}
const readWasOpen = () => localStorage.getItem(OPEN_KEY) !== "false"

export type SaveStatus = "idle" | "saving" | "saved" | "error"

type DailyNotesPanelProps = {
  today: string
  content: string | null
  /** The note of the day is not here yet: what is typed now would be written over it. */
  isLoading?: boolean
  onContentChange: (json: string) => void
  saveStatus: SaveStatus
  selectedDate?: string
  onDateChange?: (date: string) => void
  userName?: string
  userImageUrl?: string
  lastUpdatedAt?: number
}

export function DailyNotesPanel({
  today,
  content,
  isLoading = false,
  onContentChange,
  saveStatus,
  selectedDate,
  onDateChange,
  userName,
  userImageUrl,
  lastUpdatedAt,
}: DailyNotesPanelProps) {
  // As it was left in this browser (open on the server render), until it is toggled here.
  const wasOpen = useSyncExternalStore(noopSubscribe, readWasOpen, () => true)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const isOpen = toggled ?? wasOpen
  const [internalDate, setInternalDate] = useState(today)

  const date = selectedDate ?? internalDate
  const handleDateChange = onDateChange ?? setInternalDate
  const onToday = isToday(date, today)

  const togglePanel = useCallback(() => {
    setToggled(!isOpen)
    localStorage.setItem(OPEN_KEY, String(!isOpen))
  }, [isOpen])

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden px-6">
      {/* "DAILY NOTES" overline label — sits above the heading with minimal space */}
      <div className="group/label flex items-center gap-1.5 pb-0.5">
        <span className="text-xs font-medium text-muted-foreground select-none">
          Daily Notes
        </span>
        <Button
          type="button"
          variant="quiet"
          size="icon-xs"
          className="reveal group-hover/label:opacity-100"
          aria-label={isOpen ? "Collapse notes panel" : "Expand notes panel"}
          onClick={togglePanel}
        >
          <ChevronsRight className="size-3" />
        </Button>
        <span className="ml-auto">
          <SaveStatusIndicator status={saveStatus} />
        </span>
      </div>

      {isOpen && (
        <>
          {/* Date heading — the task panel's title size */}
          <div className="group/date flex items-baseline gap-2">
            <h2 className="text-xl leading-7 font-semibold tracking-tight">
              {formatNoteDateHeading(date, today)}
            </h2>
            <nav
              className="flex items-center gap-px reveal transition-opacity group-hover/date:opacity-100"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") handleDateChange(getPrevDay(date))
                if (e.key === "ArrowRight" && !onToday) handleDateChange(getNextDay(date))
              }}
            >
              <Button
                type="button"
                variant="quiet"
                size="icon-xs"
                aria-label="Previous day"
                onClick={() => handleDateChange(getPrevDay(date))}
              >
                <ChevronLeft className="size-3" />
              </Button>
              <Button
                type="button"
                variant="quiet"
                size="icon-xs"
                aria-label="Next day"
                disabled={onToday}
                onClick={() => handleDateChange(getNextDay(date))}
              >
                <ChevronRight className="size-3" />
              </Button>
            </nav>
          </div>

          {/* Author + last edited */}
          {userName ? (
            <div className="mt-2 flex items-center gap-2">
              <UserAvatar size="xs" name={userName} imageUrl={userImageUrl} />
              <span className="text-xs text-muted-foreground">
                {userName}
                {lastUpdatedAt ? (
                  <span>
                    {" "}&middot; Last updated {formatLastUpdated(lastUpdatedAt, today)}
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}

          {/* Editor */}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pt-4 pb-6">
            {/* A day is its own editor: one that has the focus keeps its text, and would write it on the next day. */}
            {isLoading ? (
              <Skeleton className="min-h-75" />
            ) : (
              <DailyNotesEditor key={date} content={content} onChange={onContentChange} />
            )}
          </div>
        </>
      )}
    </div>
  )
}

function SaveStatusIndicator({ status }: { status: SaveStatus }) {
  if (status === "idle") return null

  return (
    <span
      className={cn(
        "flex items-center gap-1 text-2xs",
        status === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {status === "saving" && "Saving..."}
      {status === "saved" && <><Check className="size-3" />Saved</>}
      {status === "error" && <><AlertCircle className="size-3" />Failed to save</>}
    </span>
  )
}
