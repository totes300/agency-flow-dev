"use client"

import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useDailyNotes } from "@/lib/hooks/use-daily-notes"
import { DailyNotesPanel } from "@/components/my-tasks/daily-notes-panel"

/**
 * My Tasks' side panel, a white card on the sheet like the task panel (toolbar panel button, open by default): the existing
 * Daily Notes, as on the old My Tasks page. An admin opening
 * `/my-tasks?user=<id>` reads that member's notes.
 */
export function TodayNotes({
  me,
  viewingUserId,
  viewingUserName,
}: {
  me: { _id: Id<"users">; name: string; imageUrl?: string } | null
  /** Admin only: another member's notes (`?user=`). */
  viewingUserId: Id<"users"> | null
  viewingUserName: string | null
}) {
  const { isAuthenticated } = useConvexAuth()
  const noteTargetUserId = viewingUserId ?? me?._id
  const upsertNote = useMutation(api.dailyNotes.upsert)
  const { today, noteDate, setNoteDate, saveStatus, handleNoteChange } = useDailyNotes({ noteTargetUserId, upsertNote })
  const note = useQuery(
    api.dailyNotes.get,
    isAuthenticated && noteTargetUserId ? { userId: noteTargetUserId, date: noteDate } : "skip",
  )

  return (
    <aside className="surface-float mr-2 mb-2 ml-1 hidden w-100 shrink-0 overflow-hidden rounded-lg pt-4 lg:flex lg:flex-col" aria-label="Daily notes">
      <DailyNotesPanel
        today={today}
        content={note?.content ?? null}
        isLoading={note === undefined}
        onContentChange={handleNoteChange}
        saveStatus={saveStatus}
        selectedDate={noteDate}
        onDateChange={setNoteDate}
        userName={viewingUserId ? (viewingUserName ?? "Team member") : me?.name}
        userImageUrl={viewingUserId ? undefined : me?.imageUrl}
        lastUpdatedAt={note?.updatedAt}
      />
    </aside>
  )
}
