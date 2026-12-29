"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { createDraftSession } from "@/lib/workflows/draft-session"

export type Workflow = NonNullable<FunctionReturnType<typeof api.workflows.get>>
export type DraftEditor = ReturnType<typeof useDraft>

/** What is being edited (lib/workflows/draft-session.ts), kept up to date and saved before the page is left. */
export function useDraft(workflow: Workflow) {
  const update = useMutation(api.workflows.update)
  const [session] = useState(() => createDraftSession(workflow, (change) => update({ id: workflow._id, ...change })))
  const { history, save } = useSyncExternalStore(session.subscribe, session.getState, session.getState)

  const { name: serverName, draft, revision } = workflow
  useEffect(() => session.receive({ name: serverName, draft, revision }), [session, serverName, draft, revision])

  useEffect(() => {
    const flush = () => void session.flush()
    const flushHidden = () => {
      if (document.visibilityState === "hidden") flush()
    }
    const leave = async () => {
      const { name } = session.getState().history.present
      await session.flush()
      if (session.getState().save.status !== "saved") toast.error(`Your last changes to “${name}” were not saved.`)
    }
    // First in line, so that Convex sees the save and asks before the page closes.
    window.addEventListener("beforeunload", flush, { capture: true })
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", flushHidden)
    return () => {
      window.removeEventListener("beforeunload", flush, { capture: true })
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", flushHidden)
      void leave()
    }
  }, [session])

  const { change, rename, flush, reload, drop } = session
  return {
    ...history.present,
    saveState: save,
    change,
    rename,
    undo: history.past.length > 0 ? session.undo : null,
    redo: history.future.length > 0 ? session.redo : null,
    flush,
    reload,
    drop,
  }
}
