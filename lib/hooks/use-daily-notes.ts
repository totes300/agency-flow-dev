import { useState, useRef, useCallback, useEffect } from "react"
import { type Id } from "@/convex/_generated/dataModel"
import { type SaveStatus } from "@/components/my-tasks/daily-notes-panel"
import { useToday } from "@/lib/hooks/use-today"

type UseDailyNotesParams = {
  noteTargetUserId: Id<"users"> | undefined
  /** An earlier day that was turned to; null = today's note, which becomes the next day's at midnight. */
  earlier: string | null
  setEarlier: (date: string | null) => void
  upsertNote: (args: { userId: Id<"users">; date: string; content: string }) => Promise<unknown>
}

type Page = { userId: Id<"users">; date: string }
const keyOf = ({ userId, date }: Page) => `${userId} ${date}`

/** Text whose save failed, by person and day. Stays until it is saved, also while the notes are closed. */
const failed = new Map<string, string>()
/** The last text sent for a page: an older one that fails after it no longer matters. */
const sending = new Map<string, string>()

export function useDailyNotes({ noteTargetUserId, earlier, setEarlier, upsertNote }: UseDailyNotesParams) {
  const today = useToday()
  const noteDate = earlier ?? today
  const setNoteDate = useCallback((date: string) => setEarlier(date === today ? null : date), [setEarlier, today])
  const pageKey = noteTargetUserId ? keyOf({ userId: noteTargetUserId, date: noteDate }) : null
  const [saving, setSaving] = useState<{ key: string | null; status: SaveStatus }>({ key: null, status: "idle" })
  const openKey = useRef(pageKey)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** What was typed and is not sent yet, bound to its own day. */
  const unsavedRef = useRef<{ page: Page; json: string } | null>(null)
  const upsertRef = useRef(upsertNote)
  useEffect(() => {
    upsertRef.current = upsertNote
  }, [upsertNote])

  const save = useCallback(async (page: Page, json: string) => {
    const key = keyOf(page)
    /** Another day's page says nothing about this one. */
    const say = (status: SaveStatus) => {
      if (openKey.current === key) setSaving({ key, status })
    }
    failed.delete(key)
    sending.set(key, json)
    try {
      await upsertRef.current({ ...page, content: json })
      say("saved")
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current)
      savedTimeoutRef.current = setTimeout(() => say("idle"), 2000)
    } catch {
      if (sending.get(key) === json) failed.set(key, json)
      say("error")
    } finally {
      if (sending.get(key) === json) sending.delete(key)
    }
  }, [])

  /** Sends what waits for the pause in typing. */
  const flush = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const unsaved = unsavedRef.current
    unsavedRef.current = null
    if (unsaved) void save(unsaved.page, unsaved.json)
  }, [save])

  const handleNoteChange = useCallback(
    (json: string) => {
      if (!noteTargetUserId) return
      const page = { userId: noteTargetUserId, date: noteDate }
      setSaving({ key: keyOf(page), status: "saving" })
      if (debounceRef.current) clearTimeout(debounceRef.current)
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current)
      unsavedRef.current = { page, json }
      debounceRef.current = setTimeout(flush, 500)
    },
    [noteTargetUserId, noteDate, flush],
  )

  // Turning the page (midnight does it too) or leaving saves the last words on the day they were written on.
  // A page whose save failed is tried again when it is opened.
  useEffect(() => {
    openKey.current = pageKey
    const again = pageKey ? failed.get(pageKey) : undefined
    if (noteTargetUserId && again !== undefined) void save({ userId: noteTargetUserId, date: noteDate }, again)
    return () => {
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current)
      flush()
    }
  }, [pageKey, noteTargetUserId, noteDate, save, flush])

  // So does closing the tab.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", flush)
    // Before Convex's own listener, which then asks to stay until the text is saved.
    window.addEventListener("beforeunload", flush, true)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("beforeunload", flush, true)
    }
  }, [flush])

  return {
    today,
    noteDate,
    setNoteDate,
    saveStatus: saving.key === pageKey ? saving.status : "idle",
    /** What was written on this page and could not be saved: it stands before what the server has. */
    unsaved: (pageKey ? failed.get(pageKey) : undefined) ?? null,
    handleNoteChange,
  }
}
