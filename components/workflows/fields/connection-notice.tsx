"use client"

import Link from "next/link"
import { PlugIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { ConnectionKind } from "@/convex/workflows/model"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { settingsHref } from "@/lib/settings-links"

const NAMES: Record<ConnectionKind, string> = { slack: "Slack", email: "Email" }

/** Says so when a step cannot send anything, and where to change that. */
export function ConnectionNotice({ kind }: { kind: ConnectionKind }) {
  const { data: connections } = useOptionalQuery(api.connections.get, {})
  if (!connections) return null
  const connection = connections[kind]
  if (connection && !connection.problem) return null
  return (
    <Alert variant="warning">
      <PlugIcon />
      <AlertDescription>{connection ? `${NAMES[kind]} does not work any more.` : `${NAMES[kind]} is not connected yet.`}</AlertDescription>
      <AlertAction>
        <Button asChild variant="outline" size="sm">
          <Link href={settingsHref("integrations")}>{connection ? "Connect again" : "Connect"}</Link>
        </Button>
      </AlertAction>
    </Alert>
  )
}
