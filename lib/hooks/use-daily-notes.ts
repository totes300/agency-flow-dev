import { useState, useRef, useCallback, useEffect } from "react"
import { type Id } from "@/convex/_generated/dataModel"
import { type SaveStatus } from "@/components/my-tasks/daily-notes-panel"
import { useToday } from "@/lib/hooks/use-today"

type UseDailyNotesParams = {
  noteTargetUserId: Id<"users"> | undefined
  upsertNote: (args: { userId: Id<"users">; date: string; content: string }) => Promise<unknown>
}

export function useDailyNotes({ noteTargetUserId, upsertNote }: UseDailyNotesParams) {
  const today = useToday()
  /** An earlier day that was turned to; null = today's note, which becomes the next day's at midnight. */
  const [earlier, setEarlier] = useState<string | null>(null)
  const noteDate = earlier ?? today
  const setNoteDate = useCallback((date: string) => setEarlier(date === today ? null : date), [today])
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle")
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** What was typed and is not saved yet, bound to its own day. */
  const unsavedRef = useRef<(() => Promise<void>) | null>(null)
  const savedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleNoteChange = useCallback(
    (json: string) => {
      if (!noteTargetUserId) return
      setSaveStatus("saving")

      if (debounceRef.current) clearTimeout(debounceRef.current)
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current)

      const save = async () => {
        unsavedRef.current = null
        try {
          await upsertNote({ userId: noteTargetUserId, date: noteDate, content: json })
          setSaveStatus("saved")
          savedTimeoutRef.current = setTimeout(() => setSaveStatus("idle"), 2000)
        } catch {
          setSaveStatus("error")
        }
      }
      unsavedRef.current = save
      debounceRef.current = setTimeout(save, 500)
    },
    [noteTargetUserId, noteDate, upsertNote],
  )

  // Turning the page (midnight does it too) or leaving saves the last words on the day they were written on.
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current)
      void unsavedRef.current?.()
    }
  }, [noteDate, noteTargetUserId])

  return { today, noteDate, setNoteDate, saveStatus, handleNoteChange }
}
