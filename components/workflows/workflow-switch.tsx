"use client"

import { useState } from "react"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useAskingCount } from "@/components/workflows/approvals/use-asking-count"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Switch } from "@/components/ui/switch"
import { toastError } from "@/lib/toast-helpers"
import { waitingEmailsWords } from "@/lib/workflows/approvals"

type Props = { id: Id<"workflows">; name: string; enabled: boolean; disabled?: boolean; "aria-label": string }

/** Turns a workflow on or off. It asks first when emails wait for an OK, because those cannot be sent while it is off. */
export function WorkflowSwitch({ id, name, enabled, ...props }: Props) {
  const countAsking = useAskingCount()
  const [askingCount, setAskingCount] = useState<number | null>(null)
  // The switch moves at once, and back if that failed.
  const setEnabled = useMutation(api.workflows.setEnabled).withOptimisticUpdate((store, change) => {
    const list = store.getQuery(api.workflows.list, {})
    if (list) store.setQuery(api.workflows.list, {}, list.map((row) => (row._id === change.id ? { ...row, enabled: change.enabled } : row)))
    const open = store.getQuery(api.workflows.get, { id: change.id })
    if (open) store.setQuery(api.workflows.get, { id: change.id }, { ...open, enabled: change.enabled })
  })

  const turn = async (next: boolean, isSure = false) => {
    try {
      const waiting = next || isSure ? 0 : await countAsking(id)
      if (waiting > 0) {
        setAskingCount(waiting)
        return
      }
      await setEnabled({ id, enabled: next })
      if (next) toast.success(`“${name}” is on`)
      else toast(`“${name}” is off`, { description: "Nothing new starts. Open runs pause until you turn it on again." })
    } catch (error) {
      toastError(error, `Could not turn “${name}” ${next ? "on" : "off"}`)
    }
  }

  return (
    <>
      <Switch checked={enabled} onCheckedChange={(next) => void turn(next)} {...props} />
      <ConfirmDialog
        open={askingCount !== null}
        onOpenChange={(open) => !open && setAskingCount(null)}
        title={`Turn “${name}” off?`}
        description={`${waitingEmailsWords(askingCount ?? 0)} for an OK. None of them can be sent while the workflow is off. They are back when you turn it on again.`}
        confirmLabel="Turn it off"
        onConfirm={() => void turn(false, true)}
      />
    </>
  )
}
