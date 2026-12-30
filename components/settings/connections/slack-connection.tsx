"use client"

import { useState } from "react"
import { useAction } from "convex/react"
import { api } from "@/convex/_generated/api"
import { ConnectionActions } from "@/components/settings/connections/connection-actions"
import { ConnectionCard } from "@/components/settings/connections/connection-card"
import type { Connections } from "@/components/settings/connections/settings-connections"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toastError } from "@/lib/toast-helpers"

export function SlackConnection({ slack, canConnect }: { slack: Connections["slack"]; canConnect: boolean }) {
  const isWorking = slack !== null && !slack.problem
  return (
    <ConnectionCard
      name="Slack"
      connection={slack}
      actions={
        <>
          {isWorking || !canConnect ? null : <ConnectButton label={slack ? "Connect again" : "Connect Slack"} />}
          {slack ? <ConnectionActions kind="slack" isWorking={isWorking} /> : null}
        </>
      }
    >
      {slack ? <p>{slack.teamName}</p> : null}
      {isWorking ? null : <p className="text-muted-foreground">{canConnect ? "Workflows can write in your channels and to people on your team." : "Slack is not set up on this server, so it cannot be connected here."}</p>}
    </ConnectionCard>
  )
}

/** Slack asks for permission on its own page, and comes back to /settings/slack. */
function ConnectButton({ label }: { label: string }) {
  const start = useAction(api.connections.startSlack)
  const [isLeaving, setIsLeaving] = useState(false)
  const connect = async () => {
    setIsLeaving(true)
    try {
      window.location.assign((await start({})).url)
    } catch (error) {
      toastError(error, "Could not open Slack")
      setIsLeaving(false)
    }
  }
  return (
    <Button size="sm" disabled={isLeaving} onClick={() => void connect()}>
      {isLeaving ? <Spinner /> : null}
      {label}
    </Button>
  )
}
