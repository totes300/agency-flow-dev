"use client"

import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"

/** Turns a workflow on or off. The switch moves at once, and back if that failed. */
export function useWorkflowSwitch() {
  const setEnabled = useMutation(api.workflows.setEnabled).withOptimisticUpdate((store, { id, enabled }) => {
    const list = store.getQuery(api.workflows.list, {})
    if (list) store.setQuery(api.workflows.list, {}, list.map((row) => (row._id === id ? { ...row, enabled } : row)))
    const open = store.getQuery(api.workflows.get, { id })
    if (open) store.setQuery(api.workflows.get, { id }, { ...open, enabled })
  })
  return async ({ id, name, enabled }: { id: Id<"workflows">; name: string; enabled: boolean }) => {
    try {
      await setEnabled({ id, enabled })
      if (enabled) toast.success(`“${name}” is on`)
      else toast(`“${name}” is off`, { description: "Nothing new starts. Open runs pause until you turn it on again." })
    } catch (error) {
      toastError(error, `Could not turn “${name}” ${enabled ? "on" : "off"}`)
    }
  }
}
