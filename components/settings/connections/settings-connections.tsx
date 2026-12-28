"use client"

import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { EmailConnection } from "@/components/settings/connections/email-connection"
import { SlackConnection } from "@/components/settings/connections/slack-connection"
import { SettingsSection } from "@/components/settings/settings-section"
import { Skeleton } from "@/components/ui/skeleton"

export type Connections = FunctionReturnType<typeof api.connections.get>

/** Where workflows send their messages from: one Slack workspace and one email account. */
export function SettingsConnections() {
  const connections = useQuery(api.connections.get, {})
  return (
    <SettingsSection title="Messages" description="Workflows write on Slack and send emails through these. One of each for the whole workspace.">
      {connections ? (
        <div className="flex flex-col gap-3">
          <SlackConnection slack={connections.slack} canConnect={connections.canConnectSlack} />
          <EmailConnection email={connections.email} />
        </div>
      ) : (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-28 rounded-lg" />
          <Skeleton className="h-28 rounded-lg" />
        </div>
      )}
    </SettingsSection>
  )
}
