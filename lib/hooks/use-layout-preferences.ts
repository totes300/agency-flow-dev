"use client"

import { useCallback, useMemo } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { LayoutPreferences } from "@/convex/lib/layoutPreferences"
import { resolveLayout, type Layout } from "@/lib/layout-options"
import { toastError } from "@/lib/toast-helpers"

/** The caller's layout choices (`users.layout`) and how to change them; a change shows at once. */
export function useLayoutPreferences(): {
  layout: Layout
  /** The stored choices have loaded (before that, `layout` is the default). */
  ready: boolean
  update: (patch: LayoutPreferences) => void
} {
  const { isAuthenticated } = useConvexAuth()
  const user = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const mutate = useMutation(api.users.updateLayout).withOptimisticUpdate((store, { patch }) => {
    const current = store.getQuery(api.users.current, {})
    if (current) store.setQuery(api.users.current, {}, { ...current, layout: { ...current.layout, ...patch } })
  })
  const layout = useMemo(() => resolveLayout(user?.layout), [user?.layout])
  const update = useCallback(
    (patch: LayoutPreferences) => void mutate({ patch }).catch((err) => toastError(err, "Failed to change the layout")),
    [mutate],
  )
  return { layout, ready: user !== undefined, update }
}
