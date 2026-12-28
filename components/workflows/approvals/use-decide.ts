"use client"

import { useState } from "react"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { plural, UNDO_MS } from "@/convex/workflows/model"
import { toastError } from "@/lib/toast-helpers"
import type { Approval } from "@/lib/workflows/approvals"

type Ids = readonly Id<"workflowMessages">[]
/** As the person read them: the server refuses one whose words changed since. */
export type ReadEmails = readonly Pick<Approval, "_id" | "revision">[]

/** Sends or skips emails that wait for an OK. All of them or none: when one is refused, nothing happened to the others. */
export function useDecide() {
  const approve = useMutation(api.workflowMessages.approve)
  const undo = useMutation(api.workflowMessages.undo)
  const skipAll = useMutation(api.workflowMessages.skip)
  const [isBusy, setIsBusy] = useState(false)

  const takeBack = async (ids: Ids) => {
    try {
      await undo({ ids: [...ids] })
      toast(ids.length === 1 ? "Not sent. It waits for an OK again." : "Not sent. They wait for an OK again.")
    } catch (error) {
      toastError(error, "Could not take it back")
    }
  }

  const decide = async (act: () => Promise<unknown>, onDone: () => void, count: number) => {
    setIsBusy(true)
    try {
      await act()
      onDone()
    } catch (error) {
      toastError(error, count === 1 ? "That did not work. The email still waits." : "That did not work. All of them still wait.")
    } finally {
      setIsBusy(false)
    }
  }

  const send = (emails: ReadEmails) =>
    decide(
      () => approve({ emails: emails.map(({ _id, revision }) => ({ id: _id, revision })) }),
      () =>
        toast.success(`${emails.length === 1 ? "Sent" : `${plural(emails.length, "email")} sent`} in ${UNDO_MS / 1000} seconds`, {
          duration: UNDO_MS,
          action: { label: "Undo", onClick: () => void takeBack(emails.map(({ _id }) => _id)) },
        }),
      emails.length,
    )
  const skip = (emails: ReadEmails) =>
    decide(
      () => skipAll({ ids: emails.map(({ _id }) => _id) }),
      () => toast(`${plural(emails.length, "email")} skipped`),
      emails.length,
    )
  return { isBusy, send, skip }
}
