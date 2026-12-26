"use client"

import { useMemo } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DailyNotesPanel } from "@/components/my-tasks/daily-notes-panel"
import { NOTES_PAGE_CLASS } from "@/components/my-tasks/today-page"
import { useDailyNotes } from "@/lib/hooks/use-daily-notes"
import { mondayOfYmd } from "@/lib/planner"
import { isTiptapEmpty } from "@/lib/tiptap-utils"
import { cn } from "@/lib/utils"

/** Something is written on it. */
function isWritten(content: string | null): boolean {
  if (!content) return false
  try {
    return !isTiptapEmpty(JSON.parse(content))
  } catch {
    return false
  }
}

/**
 * My Tasks' daily notes, a white page (toolbar panel button, open by default).
 * On Today it stands beside the list, as tall as the screen; on the other tabs
 * it is a panel at the edge. An admin opening `/my-tasks?user=<id>` reads that
 * member's notes.
 */
export function TodayNotes({
  placement,
  myId,
  viewingUserId,
  viewingUserName,
}: {
  /** `page`: inside the scrolling Today page. `side`: beside a list that scrolls by itself. */
  placement: "page" | "side"
  myId: Id<"users"> | null
  /** Admin only: another member's notes (`?user=`). */
  viewingUserId: Id<"users"> | null
  viewingUserName: string | null
}) {
  const { isAuthenticated } = useConvexAuth()
  const noteTargetUserId = viewingUserId ?? myId ?? undefined
  const upsertNote = useMutation(api.dailyNotes.upsert)
  const { today, noteDate, setNoteDate, saveStatus, handleNoteChange } = useDailyNotes({ noteTargetUserId, upsertNote })
  const week = useQuery(
    api.dailyNotes.week,
    isAuthenticated && noteTargetUserId ? { userId: noteTargetUserId, from: mondayOfYmd(noteDate) } : "skip",
  )
  const written = useMemo(() => new Set(week?.filter((n) => isWritten(n.content)).map((n) => n.date)), [week])

  return (
    <aside
      aria-label="Daily notes"
      className={cn(
        "surface-float hidden shrink-0 flex-col overflow-hidden lg:flex",
        placement === "page" ? NOTES_PAGE_CLASS : "mr-2 mb-2 ml-1 w-100 rounded-lg",
      )}
    >
      <DailyNotesPanel
        today={today}
        date={noteDate}
        written={written}
        content={week?.find((n) => n.date === noteDate)?.content ?? null}
        isLoading={week === undefined}
        ownerName={viewingUserId ? (viewingUserName ?? "Team member") : null}
        saveStatus={saveStatus}
        onContentChange={handleNoteChange}
        onDateChange={setNoteDate}
      />
    </aside>
  )
}
