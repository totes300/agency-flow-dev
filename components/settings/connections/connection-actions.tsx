"use client"

import { useState } from "react"
import { useAction } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { ConnectionKind } from "@/convex/workflows/model"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { waitingEmailsWords } from "@/lib/workflows/approvals"
import { toastError } from "@/lib/toast-helpers"

const WORDS: Record<ConnectionKind, { name: string; sent: string }> = {
  slack: { name: "Slack", sent: "Sent. Look at your direct messages in Slack." },
  email: { name: "email", sent: "Sent. Look at your inbox." },
}

/** What a connected account can do: write to the admin who asks, and be forgotten. */
export function ConnectionActions({ kind, isWorking }: { kind: ConnectionKind; isWorking: boolean }) {
  const sendTest = useAction(api.connections.sendTest)
  const disconnect = useAction(api.connections.disconnect)
  const [busy, setBusy] = useState<"test" | "disconnect" | null>(null)
  const [isAsking, setIsAsking] = useState(false)
  const { name, sent } = WORDS[kind]
  const { data: askingCount = 0 } = useOptionalQuery(api.workflowMessages.countAsking, kind === "email" && isAsking ? {} : "skip")
  const waiting = askingCount > 0 ? ` ${waitingEmailsWords(askingCount)} for an OK, and cannot be sent until then.` : ""

  const test = async () => {
    setBusy("test")
    try {
      const result = await sendTest({ kind })
      if (result.ok) toast.success(sent)
      else toast.error(result.error)
    } catch (error) {
      toastError(error, "Could not send the test")
    } finally {
      setBusy(null)
    }
  }
  const forget = async () => {
    setBusy("disconnect")
    try {
      await disconnect({ kind })
      toast(`Your ${name} is disconnected`)
    } catch (error) {
      toastError(error, `Could not disconnect ${name}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {isWorking ? (
        <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void test()}>
          {busy === "test" ? <Spinner /> : null}
          Send a test to me
        </Button>
      ) : null}
      <Button variant="quiet-destructive" size="sm" disabled={busy !== null} onClick={() => setIsAsking(true)}>
        Disconnect
      </Button>
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={`Disconnect ${name}?`}
        description={`Workflows cannot send anything through it until you connect it again.${waiting} A run that gets to such a step stops there.`}
        confirmLabel="Disconnect"
        variant="destructive"
        onConfirm={() => void forget()}
      />
    </>
  )
}
