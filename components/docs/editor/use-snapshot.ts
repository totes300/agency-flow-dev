"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useConvex } from "convex/react"
import type { JSONContent } from "@tiptap/core"
import { api } from "@/convex/_generated/api"
import type { Snapshot } from "@/components/docs/editor/doc-sync"
import { refusalOf } from "@/components/docs/editor/sync-errors"
import { docSchema } from "@/lib/docs/schema"

type Loaded = { snapshot: Snapshot } | { failed: string }

/** A page that cannot stay up to date is opened again by itself, but not over and over. */
const REOPEN_PAUSE_MS = 60_000

/** The text an editor starts from: read once, every later change comes in as steps. */
export function useSnapshot(docId: string) {
  const convex = useConvex()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded } | null>(null)
  const key = `${docId}:${attempt}`
  const reopenedAt = useRef(0)

  useEffect(() => {
    let current = true
    const settle = (result: Loaded) => {
      if (current) setLoaded({ key, result })
    }
    convex.query(api.docs.sync.getSnapshot, { id: docId }).then(
      (result) => {
        if (result.content === null) return settle({ failed: "This page has no text." })
        try {
          const content = JSON.parse(result.content) as JSONContent
          // An editor quietly drops what it does not know, and would save the rest over it.
          docSchema().nodeFromJSON(content).check()
          settle({ snapshot: { content, version: result.version } })
        } catch {
          settle({ failed: "This page could not be shown. Reload the app and try again." })
        }
      },
      (error) => settle({ failed: refusalOf(error)?.message ?? "This page could not be opened." }),
    )
    return () => {
      current = false
    }
  }, [convex, docId, key])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  const reopen = useCallback(() => {
    const now = Date.now()
    const wait = Math.max(0, reopenedAt.current + REOPEN_PAUSE_MS - now)
    reopenedAt.current = now + wait
    if (wait === 0) reload()
    else setTimeout(reload, wait)
  }, [reload])
  return { key, result: loaded?.key === key ? loaded.result : null, reload, reopen }
}
